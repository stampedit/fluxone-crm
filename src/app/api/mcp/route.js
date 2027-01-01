import { NextResponse } from 'next/server';
import { requireMember } from '@/lib/server/auth';
import { AGENT_ACTIONS, AgentActionError, executeAgentAction } from '@/lib/server/agentActions';

const tools = AGENT_ACTIONS.map((action) => ({
  name: action.name,
  description: action.description,
  inputSchema: {
    type: 'object',
    additionalProperties: true,
    description: `Validated input for ${action.name}. See GET /api/agent for examples and required confirmation fields.`,
  },
}));

const rpcError = (id, code, message, data) => NextResponse.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message, data } });
const rpcResult = (id, result) => NextResponse.json({ jsonrpc: '2.0', id: id ?? null, result });

export async function GET(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  return NextResponse.json({
    server: 'fluxone',
    transport: 'streamable-http-json-rpc',
    authentication: 'Supabase bearer token for a workspace admin or operator',
    tools,
  });
}

export async function POST(request) {
  const auth = await requireMember(request, { roles: ['admin', 'operator'] });
  if (auth.response) return auth.response;
  let message;
  try {
    message = await request.json();
  } catch {
    return rpcError(null, -32700, 'Parse error');
  }
  const { id, method, params } = message || {};
  if (!method || typeof method !== 'string') return rpcError(id, -32600, 'Invalid JSON-RPC request');
  try {
    if (method === 'initialize') {
      return rpcResult(id, {
        protocolVersion: params?.protocolVersion || '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'fluxone', version: 'workspace-actions' },
      });
    }
    if (method === 'tools/list') return rpcResult(id, { tools });
    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments) ? params.arguments : {};
      const output = await executeAgentAction({ auth, action: name, input: args });
      return rpcResult(id, {
        content: [{ type: 'text', text: JSON.stringify(output, null, 2) }],
        structuredContent: output,
        isError: false,
      });
    }
    return rpcError(id, -32601, `Method not found: ${method}`);
  } catch (error) {
    if (error instanceof AgentActionError) {
      return rpcResult(id, {
        content: [{ type: 'text', text: `${error.code}: ${error.message}` }],
        isError: true,
      });
    }
    console.error('MCP action failed:', error);
    return rpcError(id, -32603, 'Internal error');
  }
}
