import { z } from 'zod';

const providerTypeSchema = z.enum([
  'auto',
  'openai_compatible',
  'gemini',
  'anthropic',
  'ollama',
]);

const backupKeyEntrySchema = z.object({
  label: z.string().max(60).optional(),
  key: z.string().max(500),
  exhausted: z.boolean().optional(),
});

export const providerUpsertSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio.').max(80),
  oldName: z.string().trim().max(80).optional(),
  type: providerTypeSchema.default('auto'),
  url: z.string().trim().min(1, 'El endpoint es obligatorio.').max(500),
  model: z.string().trim().min(1, 'El modelo es obligatorio.').max(160),
  key: z.string().max(500).optional(),
  backupKeys: z.array(backupKeyEntrySchema).max(10).optional(),
  keepExistingKey: z.boolean().optional(),
  enabled: z.boolean().optional(),
  priority: z.coerce.number().min(1).max(999).optional(),
});

export const providerSyncSchema = z.object({
  providers: z.array(z.record(z.string(), z.unknown())).max(50),
});

export const providerRotateKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
  newKey: z.string().max(500).optional(),
  backupIndex: z.number().int().min(0).max(20).optional(),
  label: z.string().max(60).optional(),
  archiveOldKey: z.boolean().optional(),
  markOldExhausted: z.boolean().optional(),
  reactivateBackupIndex: z.number().int().min(0).max(20).optional(),
  deleteBackupIndex: z.number().int().min(0).max(20).optional(),
});

export const providerTestSchema = z.object({
  name: z.string().trim().max(80).optional(),
  type: providerTypeSchema.default('auto'),
  url: z.string().trim().min(1, 'Completa el endpoint.').max(500),
  model: z.string().trim().min(1, 'Completa el modelo.').max(160),
  key: z.string().max(500).optional(),
  useStoredKey: z.boolean().optional(),
});

export const providerModelsSchema = z.object({
  name: z.string().trim().max(80).optional(),
  type: providerTypeSchema.default('auto'),
  url: z.string().trim().min(1, 'Completa el endpoint.').max(500),
  key: z.string().max(500).optional(),
  useStoredKey: z.boolean().optional(),
});

export const chatStreamSchema = z.object({
  clientManaged: z.boolean().optional(),
  conversationId: z.union([z.string(), z.number()]).optional(),
  message: z.string().max(200_000).optional(),
  provider: z.string().trim().max(80).optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
  attachmentIds: z.array(z.string().max(100)).max(20).optional(),
  history: z.array(z.unknown()).max(100).optional(),
});

export const workspaceAuthorizeSchema = z.object({
  folderPath: z.string().max(500).optional(),
  sandboxName: z.string().max(120).optional(),
});

export const workspaceFileCreateSchema = z.object({
  path: z.string().trim().min(1).max(500),
  content: z.string().max(2_000_000).default(''),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const workspaceFileSaveSchema = z.object({
  path: z.string().trim().min(1).max(500),
  content: z.string().max(2_000_000),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const backupRestoreSchema = z.object({
  backupId: z.string().trim().min(1).max(600),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const approvalConfirmSchema = z.object({
  scope: z.enum([
    'agent_apply',
    'agent_apply_all',
    'agent_autonomous',
    'agent_command',
    'agent_tests',
    'workspace_file_create',
    'workspace_file_save',
    'backup_restore',
  ]),
  payload: z.unknown(),
});

export const agentTaskSchema = z.object({
  task: z.string().trim().min(1, 'Ingresa una instrucción para el agente.').max(50_000),
  provider: z.string().trim().max(80).optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
});

export const agentDiagnoseSchema = z.object({
  errorOutput: z.string().max(100_000).default(''),
  task: z.string().max(50_000).default(''),
  provider: z.string().trim().max(80).optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
});

export const agentAutonomousSchema = z.object({
  task: z.string().max(50_000).default(''),
  provider: z.string().trim().max(80).optional(),
  providerConfig: z.record(z.string(), z.unknown()).optional(),
  maxIterations: z.coerce.number().int().min(1).max(4).default(2),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentPreviewSchema = z.object({
  path: z.string().trim().min(1).max(500),
  content: z.string().max(2_000_000).default(''),
  action: z.enum(['modify', 'create']).optional(),
});

export const agentApplySchema = z.object({
  change: z.object({
    path: z.string().trim().min(1).max(500),
    action: z.enum(['modify', 'create']),
    original_hash: z.string().nullable(),
    new_content: z.string().max(2_000_000),
  }),
  previewToken: z.string().min(10, 'Token de vista previa requerido.'),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentApplyAllSchema = z.object({
  changes: z
    .array(
      z.object({
        path: z.string().trim().min(1).max(500),
        action: z.enum(['modify', 'create']),
        content: z.string().max(2_000_000),
      })
    )
    .min(1),
  proposalToken: z.string().min(10, 'Token de propuesta requerido.'),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentCommandSchema = z.object({
  command: z.string().trim().min(1).max(1000),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export const agentTestsSchema = z.object({
  target: z.string().trim().max(300).optional(),
  approvalToken: z.string().min(10, 'Token de aprobación requerido.'),
});

export function parseWithSchema<T>(
  schema: z.ZodType<T>,
  data: unknown
): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new Error(first?.message || 'Datos de entrada inválidos.');
  }
  return result.data;
}
