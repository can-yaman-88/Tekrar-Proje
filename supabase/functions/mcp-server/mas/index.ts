// The MAS cockpit for an outside AI: Projeler, Günüm (the day planner) and
// MAS — read and changed the way the student does by hand. These files are
// the MAS side of the glass wall inside the MCP server (glass-wall.test.ts
// holds them to the MAS functions' rules); the rest of mcp-server is the study
// side and never names a MAS table.
import type { ToolDef } from '../tool-def.ts';
import { MAS_READ_TOOLS } from './read.ts';
import { MAS_WRITE_TOOLS } from './write.ts';

export const MAS_TOOLS: readonly ToolDef[] = [...MAS_READ_TOOLS, ...MAS_WRITE_TOOLS];
