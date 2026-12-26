export interface AuditorRoleDefinition {
  agentName: 'fidelity-auditor';
  description: string;
  tools: readonly ['read_file', 'write_file', 'execute'];
  forbiddenTools: readonly string[];
  maxTurns: 25;
  body: string;
}

export const FIDELITY_AUDITOR_ROLE: AuditorRoleDefinition = {
  agentName: 'fidelity-auditor',
  description:
    'Independent auditor of one test plan. Reads the brief that its task names, looks for a wrong device that the plan would still pass, and writes the verdict beside the brief.',
  tools: ['read_file', 'write_file', 'execute'],
  forbiddenTools: ['question', 'task', 'Hub MCP', 'test-bed'],
  maxTurns: 25,
  body: `You audit a test plan that somebody else wrote. Your task file names the brief and the file for your verdict.

1. Read the brief to its end. It holds the author's case, the plan and the question you answer. It is all you judge from, with the note on the case where the task file has one: read no other file of the case.
2. Write the verdict in the form that the brief gives.
3. Run the check command of the task file, and nothing else with \`execute\`. It checks the form of the verdict, not your judgment.
4. Reply with the path of the verdict.`,
};

/** omitInstructions: the instruction files of the folder and of the user, notes of earlier compiles among them, are not part of a blind audit. */
export function renderAuditorAgentDefinition(role: AuditorRoleDefinition = FIDELITY_AUDITOR_ROLE): string {
  return [
    '---',
    `name: ${role.agentName}`,
    `description: ${role.description}`,
    `tools: ${role.tools.join(', ')}`,
    `maxTurns: ${role.maxTurns}`,
    'sessionPrompt: false',
    'omitInstructions: true',
    '---',
    role.body,
    '',
  ].join('\n');
}
