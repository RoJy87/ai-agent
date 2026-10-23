import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ChatCompletionTool } from "openai/resources/chat/completions.js";
import type { MCPServerConfig } from "../config.js";

interface ConnectedServer {
  name: string;
  client: Client;
  transport: StdioClientTransport;
}

export class MCPManager {
  private servers = new Map<string, ConnectedServer>();
  private toolToServer = new Map<string, string>();

  async startServers(configs: MCPServerConfig[]): Promise<void> {
    for (const cfg of configs) {
      try {
        const transport = new StdioClientTransport({
          command: cfg.command,
          args: cfg.args,
        });

        const client = new Client({
          name: "ai-assistant",
          version: "1.0.0",
        });

        await client.connect(transport);

        this.servers.set(cfg.name, { name: cfg.name, client, transport });
        console.error(`  ✓ MCP ${cfg.name} подключён`);
      } catch (e: any) {
        console.error(`  ⚠ MCP ${cfg.name}: ошибка подключения: ${e.message}`);
      }
    }
  }

  async getToolSchemas(): Promise<ChatCompletionTool[]> {
    const schemas: ChatCompletionTool[] = [];

    for (const [serverName, server] of this.servers) {
      try {
        const result = await server.client.listTools();

        for (const tool of result.tools) {
          const fullName = `mcp_${serverName}_${tool.name}`;
          this.toolToServer.set(fullName, serverName);

          schemas.push({
            type: "function",
            function: {
              name: fullName,
              description: tool.description || "",
              parameters: (tool.inputSchema as any) || {
                type: "object",
                properties: {},
                required: [],
              },
            },
          });
        }
      } catch (e: any) {
        console.error(`  ⚠ MCP ${serverName}: ошибка получения tools: ${e.message}`);
      }
    }

    return schemas;
  }

  async callTool(fullToolName: string, args: Record<string, any>): Promise<string> {
    const serverName = this.toolToServer.get(fullToolName);
    if (!serverName || !this.servers.has(serverName)) {
      return `Ошибка: MCP сервер для ${fullToolName} не найден`;
    }

    const prefix = `mcp_${serverName}_`;
    const originalName = fullToolName.slice(prefix.length);
    const server = this.servers.get(serverName)!;

    try {
      const result = await server.client.callTool({
        name: originalName,
        arguments: args,
      });

      // Собираем текстовый контент
      const texts: string[] = [];
      if (Array.isArray(result.content)) {
        for (const part of result.content) {
          if (typeof part === "object" && part.type === "text" && typeof part.text === "string") {
            texts.push(part.text);
          }
        }
      }
      return texts.length > 0 ? texts.join("\n") : JSON.stringify(result);
    } catch (e: any) {
      return `Ошибка MCP ${fullToolName}: ${e.message}`;
    }
  }

  hasTool(name: string): boolean {
    return this.toolToServer.has(name);
  }

  async shutdown(): Promise<void> {
    for (const server of this.servers.values()) {
      try {
        await server.client.close();
      } catch {
        /* ignore */
      }
    }
    this.servers.clear();
    this.toolToServer.clear();
  }

  get connectedCount(): number {
    return this.servers.size;
  }

  getToolNames(): string[] {
    return [...this.toolToServer.keys()];
  }
}
