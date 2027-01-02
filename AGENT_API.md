# FluxOne Agent and MCP API

FluxOne exposes a narrow, authenticated workspace-action API for future external agents. It does **not** expose unrestricted SQL, service-role credentials, mailbox tokens or production secrets.

## Authentication

Send a Supabase user access token as a bearer token. The authenticated user must be an `admin` or `operator` member of the workspace being accessed. Every action is isolated to that workspace through the existing membership/RLS model.

```http
Authorization: Bearer <supabase-user-access-token>
Content-Type: application/json
```

Do not put tokens in URLs, browser code, GitHub, prompts or audit logs.

## Direct action endpoint

List actions:

```http
GET /api/agent
```

Execute an action:

```http
POST /api/agent
```

```json
{
  "action": "list_leads",
  "input": { "status": "qualified", "limit": 25 }
}
```

Successful response:

```json
{
  "ok": true,
  "action": "list_leads",
  "output": { "leads": [], "count": 0 }
}
```

## MCP-compatible JSON-RPC endpoint

`POST /api/mcp` accepts streamable-HTTP-style JSON-RPC messages with an authenticated Supabase bearer token.

Supported methods:

- `initialize`
- `tools/list`
- `tools/call`

Example:

```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "tools/call",
  "params": {
    "name": "prepare_outreach",
    "arguments": {
      "leadIds": ["00000000-0000-4000-8000-000000000000"],
      "messageType": "initial"
    }
  }
}
```

`GET /api/mcp` returns the available tool descriptors. The endpoint is intentionally workspace-scoped and does not permit arbitrary database queries.

## Actions

| Action | Purpose | Required permission/confirmation |
| --- | --- | --- |
| `find_leads` | Search Google Places for real public business results. Never fabricates contact details. | operator |
| `list_leads` | List workspace leads with optional status, industry and search filters. | operator |
| `save_leads` | Save up to 50 verified lead records. Database duplicate guards apply. | operator |
| `update_lead_status` | Move a lead through the ten-stage sales pipeline and update follow-up/outcome fields. | operator |
| `prepare_outreach` | Generate human-reviewable outreach drafts for up to 25 existing leads. Does not send. | operator |
| `approve_message` | Approve one existing reviewed outbound draft. | operator |
| `send_message` | Send one already approved durable message. | workspace admin plus `confirmExternalCommunication: true` |
| `check_responses` | Retrieve synchronized prospect replies requiring review. | operator |
| `schedule_followups` | Prepare due non-duplicate follow-up drafts. | operator |
| `pause_campaign` | Pause a campaign and its Autopilot queue without deleting records. | operator |
| `resume_campaign` | Resume a paused campaign. Does not send messages by itself. | operator |
| `get_sales_report` | Retrieve lead, outreach, response, pipeline and revenue metrics. | operator |

## Safe external sending rule

`send_message` is not autonomous bulk outreach. It requires all of the following:

1. workspace admin role;
2. existing durable message record;
3. current status `approved` with a valid approval fingerprint;
4. exact recipient/content reviewed before approval;
5. request input `confirmExternalCommunication: true`;
6. connected explicitly selected Gmail or Microsoft mailbox, or explicitly configured legacy SMTP;
7. existing live-send or controlled-test recipient restrictions.

When live sending is disabled, only recipients configured in `OUTREACH_APPROVED_TEST_RECIPIENTS` can be sent. When live sending is enabled, approved outreach must include accurate postal-address and opt-out language. Provider acceptance, failure and uncertain-delivery states remain durable; uncertain messages are not automatically retried.

## Example agent workflows

### Find and save leads

1. `find_leads` with `{ "industry": "commercial offices", "location": "Sioux Falls, SD" }`.
2. Review returned real business data.
3. `save_leads` with verified fields only. Do not invent email addresses.

### Prepare outreach for human approval

1. `list_leads` with `{ "status": "qualified" }`.
2. `prepare_outreach` with selected `leadIds`.
3. Retrieve/review exact drafts in FluxOne.
4. `approve_message` only after review.
5. `send_message` only for an explicitly authorized controlled recipient or otherwise lawful, approved outreach.

### Daily operating report

1. `check_responses` with `{ "openOnly": true }`.
2. `schedule_followups` with `{ "limit": 10 }`.
3. `get_sales_report` with `{ "days": 30 }`.
4. `pause_campaign` if responses, suppression, provider health or business rules require intervention.

## Audit logging

Each attempted action writes a workspace-scoped row to `agent_audit_log` with action name, success/failure, timestamp, user ID and a redacted input summary. Full secrets, OAuth tokens, passwords and message bodies are not stored in audit input summaries.

## Explicit non-capabilities

The agent API does not provide:

- unrestricted SQL or table access;
- service-role key access;
- mailbox OAuth token access;
- autonomous AI-generated replies;
- bulk campaign launching without human approval;
- production schema changes;
- deletion of leads, replies, clients or campaign history;
- bypasses for suppression, duplicate prevention, provider selection or sending limits.
