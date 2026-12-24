# MAS Client MCP Server

Governed Node.js 26 + TypeScript MCP server repository provisioned by AgentLab.

## Branch Policy
- Production branch: `master`
- Integration branch: `testing`
- Custom tools are generated into `tools/custom/<platform>_<resource>_<action>.ts` via Pull Requests from `feature/*` (branched from `master`) into `testing`.
- `tools/secure-tool-wrapper.ts` is the unmodified MAS Golden Secure Wrapper and MUST NOT be altered.
