import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AgentTools, buildSafeChildEnv } from '../server/agent.ts';
import {
  isPrivateOrReservedIp,
  validateEndpointUrl,
} from '../server/providers.ts';
import {
  hashPayload,
  issueApprovalToken,
  issueSessionToken,
  verifyApprovalToken,
  verifySessionToken,
} from '../server/security.ts';
import {
  isForbiddenSystemPath,
  isSensitiveFilename,
  WorkspaceManager,
} from '../server/workspace.ts';

describe('WorkspaceManager security boundaries', () => {
  let tempRoot: string;
  let projectDir: string;
  let ws: WorkspaceManager;

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-sec-test-'));
    projectDir = path.join(tempRoot, 'demo-proj');
    fs.mkdirSync(path.join(projectDir, '.git'), { recursive: true });
    fs.writeFileSync(path.join(projectDir, 'index.ts'), 'export const x = 1;\n');
    fs.writeFileSync(path.join(projectDir, '.env'), 'SECRET=top\n');
    fs.writeFileSync(path.join(projectDir, '.env.production'), 'KEY=prod\n');
    fs.writeFileSync(path.join(projectDir, 'private.pem'), 'PEMDATA\n');
    fs.writeFileSync(path.join(projectDir, '.git', 'config'), '[core]\n');
    ws = new WorkspaceManager();
    ws.authorizeProject(projectDir);
  });

  afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('blocks traversal, absolute paths, .git, and sensitive files', () => {
    expect(() => ws.safePath('../outside.txt', projectDir)).toThrow();
    expect(() => ws.safePath('../../etc/passwd', projectDir)).toThrow();
    expect(() => ws.safePath('/etc/passwd', projectDir)).toThrow();
    expect(() => ws.safePath('.git/config', projectDir)).toThrow();
    expect(() => ws.safePath('.env', projectDir)).toThrow();
    expect(() => ws.safePath('.env.production', projectDir)).toThrow();
    expect(() => ws.safePath('private.pem', projectDir)).toThrow();
    expect(() => ws.safePath('id_rsa', projectDir)).toThrow();
  });

  it('blocks symlinks escaping or inside the project', () => {
    const linkPath = path.join(projectDir, 'link_to_etc');
    try {
      fs.symlinkSync('/etc/hosts', linkPath);
      expect(() => ws.safePath('link_to_etc', projectDir)).toThrow();
    } finally {
      if (fs.existsSync(linkPath)) fs.unlinkSync(linkPath);
    }
  });

  it('rejects forbidden system paths by prefix including user dotfiles', () => {
    expect(isForbiddenSystemPath('/')).toBe(true);
    expect(isForbiddenSystemPath('/etc')).toBe(true);
    expect(isForbiddenSystemPath('/etc/ssh')).toBe(true);
    expect(isForbiddenSystemPath('/usr/local/bin')).toBe(true);
    expect(isForbiddenSystemPath(path.join(os.homedir(), '.ssh'))).toBe(true);
    expect(isForbiddenSystemPath(path.join(os.homedir(), '.ssh', 'id_rsa'))).toBe(
      true
    );
    expect(isForbiddenSystemPath(path.join(os.homedir(), '.aws'))).toBe(true);
    expect(() => ws.validateProjectDir('/etc/ssh')).toThrow();
  });

  it('identifies sensitive filenames accurately', () => {
    expect(isSensitiveFilename('.env')).toBe(true);
    expect(isSensitiveFilename('.env.local')).toBe(true);
    expect(isSensitiveFilename('providers.json')).toBe(true);
    expect(isSensitiveFilename('cert.pem')).toBe(true);
    expect(isSensitiveFilename('app.key')).toBe(true);
    expect(isSensitiveFilename('server.ts')).toBe(false);
  });

  it('creates, saves with backup, and restores files only with approval', () => {
    expect(() => ws.createFile('notes.txt', 'v1', false, projectDir)).toThrow();
    ws.createFile('notes.txt', 'v1', true, projectDir);
    expect(ws.readFile('notes.txt', projectDir)).toBe('v1');

    const saveRes = ws.saveFile('notes.txt', 'v2', true, projectDir);
    expect(saveRes.backup).toBeTruthy();
    expect(ws.readFile('notes.txt', projectDir)).toBe('v2');

    const backups = ws.listBackups(projectDir);
    expect(backups.length).toBeGreaterThan(0);
    ws.restoreBackup(backups[0].id, true);
    expect(ws.readFile('notes.txt', projectDir)).toBe('v1');
  });
});

describe('AgentTools controlled terminal hardening', () => {
  let tempRoot: string;
  let tools: AgentTools;

  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'minato-agent-test-'));
    tools = new AgentTools(tempRoot);
  });

  afterAll(() => {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it('blocks shell metacharacters, arbitrary interpreters, and sensitive file readers', () => {
    expect(() => tools.validateCommand('ls; rm -rf /')).toThrow();
    expect(() => tools.validateCommand('ls && id')).toThrow();
    expect(() => tools.validateCommand('ls | cat')).toThrow();
    expect(() => tools.validateCommand('node -e "process.exit(1)"')).toThrow();
    expect(() => tools.validateCommand('npm run build')).toThrow();
    expect(() => tools.validateCommand('cat .env')).toThrow();
    expect(() => tools.validateCommand('head .env')).toThrow();
    expect(() => tools.validateCommand('python3 -c "print(1)"')).toThrow();
    expect(() => tools.validateCommand('python3 -m http.server')).toThrow();
    expect(() => tools.validateCommand('git push origin main')).toThrow();
    expect(() => tools.validateCommand('ls ../.env')).toThrow();
    expect(() => tools.validateCommand('git show HEAD:.env')).toThrow();
  });

  it('allows safe read/test subcommands inside workspace', () => {
    expect(tools.validateCommand('git status')).toEqual(['git', 'status']);
    expect(tools.validateCommand('ls -la')).toEqual(['ls', '-la']);
    expect(tools.validateCommand('python3 -m unittest discover')).toEqual([
      'python3',
      '-m',
      'unittest',
      'discover',
    ]);
  });

  it('strips API keys and server secrets from child process env', () => {
    const prevGroq = process.env.GROQ_API_KEY;
    const prevGemini = process.env.GEMINI_API_KEY;
    process.env.GROQ_API_KEY = 'gsk_secret_test';
    process.env.GEMINI_API_KEY = 'AIza_secret_test';
    try {
      const childEnv = buildSafeChildEnv();
      expect(childEnv.GROQ_API_KEY).toBeUndefined();
      expect(childEnv.GEMINI_API_KEY).toBeUndefined();
      expect(childEnv.PATH).toBeTruthy();
    } finally {
      if (prevGroq === undefined) delete process.env.GROQ_API_KEY;
      else process.env.GROQ_API_KEY = prevGroq;
      if (prevGemini === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = prevGemini;
    }
  });
});

describe('SSRF & provider URL validation', () => {
  it('detects private, loopback, link-local, CGNAT, and IPv6 ULA ranges', () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('172.16.5.4')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('fc00::1')).toBe(true);
    expect(isPrivateOrReservedIp('fe80::1')).toBe(true);
    expect(isPrivateOrReservedIp('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
  });

  it('enforces HTTPS for remote endpoints and allows HTTP only on loopback for local Ollama', () => {
    expect(() =>
      validateEndpointUrl('http://api.openai.com/v1/chat/completions')
    ).toThrow();
    expect(() =>
      validateEndpointUrl('https://169.254.169.254/latest/meta-data')
    ).toThrow();
    expect(() => validateEndpointUrl('https://192.168.1.1/v1')).toThrow();
    expect(() => validateEndpointUrl('https://10.0.0.5/v1')).toThrow();
    expect(validateEndpointUrl('http://127.0.0.1:11434/api/chat')).toBe(
      'http://127.0.0.1:11434/api/chat'
    );
    expect(
      validateEndpointUrl('https://api.groq.com/openai/v1/chat/completions')
    ).toBe('https://api.groq.com/openai/v1/chat/completions');
  });
});

describe('API session & single-use signed approval tokens', () => {
  it('validates issued session tokens and rejects forged tokens', () => {
    const { token } = issueSessionToken();
    expect(verifySessionToken(token)).toBe(true);
    expect(verifySessionToken(`${token}tamper`)).toBe(false);
    expect(verifySessionToken('invalid.token')).toBe(false);
  });

  it('enforces payload digest, scope, and single-use replay protection on approval tokens', () => {
    const digest = hashPayload({ path: 'src/app.ts', content: 'hello' });
    const token = issueApprovalToken('workspace_file_save', digest);

    // Wrong scope or wrong payload digest fails without consuming valid token
    expect(verifyApprovalToken(token, 'workspace_file_create', digest)).toBe(
      false
    );
    expect(
      verifyApprovalToken(
        token,
        'workspace_file_save',
        hashPayload({ path: 'src/app.ts', content: 'tampered' })
      )
    ).toBe(false);

    // First valid verification succeeds and consumes the nonce
    expect(verifyApprovalToken(token, 'workspace_file_save', digest)).toBe(
      true
    );
    // Replay is rejected
    expect(verifyApprovalToken(token, 'workspace_file_save', digest)).toBe(
      false
    );
  });
});
