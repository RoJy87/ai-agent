import type { ChatCompletionTool } from "openai/resources/chat/completions.js";
import {
  toolReadFile,
  toolWriteFile,
  toolEditFile,
  toolListFiles,
  toolReplaceLines,
  toolInsertLines,
  toolApplyPatch,
} from "./filesystem.js";
import { toolRunCommand } from "./terminal.js";
import { toolGitDiff, toolGitLog, toolGitStatus } from "./git.js";
import { toolTodo } from "../core/todo.js";
import { toolGlobFiles, toolSearchFiles } from "./search.js";
import { toolWebFetch, toolWebSearch } from "./web.js";

// ── JSON-схемы для function calling ─────────────────────────────────────────

export const TOOL_SCHEMAS: ChatCompletionTool[] = [
  {
    type: "function",
    function: {
      name: "read_file",
      description:
        "Read a file with line numbers. For big files pass offset/limit to read a slice instead of the whole file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path (relative to project root or absolute)" },
          offset: { type: "integer", description: "First line to read (1-based, default 1)" },
          limit: { type: "integer", description: "How many lines to read (default: to the end)" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "write_file",
      description: "Create or overwrite a file. Creates parent directories if needed.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          content: { type: "string", description: "Full content to write" },
        },
        required: ["path", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "replace_lines",
      description:
        "Replace lines start through end (inclusive) with new content. Use read_file first to see line numbers. More reliable than edit_file.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          start: { type: "integer", description: "First line number to replace (1-based)" },
          end: { type: "integer", description: "Last line number to replace (inclusive)" },
          content: { type: "string", description: "New content to insert" },
        },
        required: ["path", "start", "end", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "insert_lines",
      description:
        "Insert new lines after the specified line number. Use after_line=0 to insert at the beginning.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          after_line: { type: "integer", description: "Insert after this line (0 = beginning)" },
          content: { type: "string", description: "Content to insert" },
        },
        required: ["path", "after_line", "content"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "edit_file",
      description:
        "Apply a targeted edit: find exact text and replace it. Less reliable than replace_lines.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          old_text: { type: "string", description: "Exact text to find" },
          new_text: { type: "string", description: "Replacement text" },
        },
        required: ["path", "old_text", "new_text"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List all files in a directory tree (excludes node_modules, .git, __pycache__, etc.).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path (empty = project root)" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_command",
      description: "Execute a shell command in the project directory.",
      parameters: {
        type: "object",
        properties: {
          command: { type: "string", description: "Shell command to run" },
          timeout: { type: "integer", description: "Timeout in seconds (default: 60)" },
        },
        required: ["command"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "search_files",
      description:
        "Search for a regex pattern across project files. Returns matching lines with file paths and line numbers.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Regex pattern to search for" },
          glob: { type: "string", description: "Optional file glob filter (e.g. '*.py', '*.ts')" },
        },
        required: ["pattern"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "apply_patch",
      description:
        "Apply several exact-text replacements to one file atomically: all old_text must be present and unique, otherwise the file is left untouched. Preferred over replace_lines (which needs line numbers).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path" },
          edits: {
            type: "array",
            description: "Replacements to apply in order",
            items: {
              type: "object",
              properties: {
                old_text: { type: "string", description: "Exact existing text (must be unique)" },
                new_text: { type: "string", description: "Replacement text" },
              },
              required: ["old_text", "new_text"],
            },
          },
        },
        required: ["path", "edits"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "glob_files",
      description:
        "Find files by glob pattern (e.g. '*.ts', 'src/**/*.json'). Respects .gitignore.",
      parameters: {
        type: "object",
        properties: {
          pattern: { type: "string", description: "Glob pattern" },
        },
        required: ["pattern"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_fetch",
      description: "Fetch a URL and return its text content (HTML is converted to plain text).",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "http(s) URL" },
          max_chars: { type: "integer", description: "Max characters to return (default 12000)" },
        },
        required: ["url"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "todo",
      description:
        "Plan the work as a checklist. Send the FULL list every call (it replaces the previous one). Statuses: pending, in_progress, completed, cancelled.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            description: "Full checklist, in order",
            items: {
              type: "object",
              properties: {
                text: { type: "string", description: "Short step description" },
                status: {
                  type: "string",
                  enum: ["pending", "in_progress", "completed", "cancelled"],
                },
              },
              required: ["text"],
            },
          },
        },
        required: ["items"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "git_status",
      description: "Show git status of the project (read-only).",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "git_diff",
      description:
        "Show uncommitted changes as a diff (read-only). Use stat=true for a summary, staged=true for the index.",
      parameters: {
        type: "object",
        properties: {
          staged: { type: "boolean", description: "Show staged (index) changes" },
          path: { type: "string", description: "Limit to one path" },
          stat: { type: "boolean", description: "Only the summary (+/- per file)" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "git_log",
      description: "Show recent commits (read-only).",
      parameters: {
        type: "object",
        properties: {
          limit: { type: "integer", description: "How many commits (default 10, max 50)" },
        },
        required: [],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "web_search",
      description:
        "Search the internet using DuckDuckGo. Returns top 5 results with title, snippet and URL.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query" },
        },
        required: ["query"],
      },
    },
  },
];

// ── Реестр: имя → функция ──────────────────────────────────────────────────

type ToolFunction = (args: Record<string, any>) => string | Promise<string>;

export const TOOL_REGISTRY = new Map<string, ToolFunction>();
TOOL_REGISTRY.set("read_file", (a) => toolReadFile(a.path, a.offset, a.limit));
TOOL_REGISTRY.set("apply_patch", (a) => toolApplyPatch(a.path, a.edits));
TOOL_REGISTRY.set("glob_files", (a) => toolGlobFiles(a.pattern));
TOOL_REGISTRY.set("web_fetch", (a) => toolWebFetch(a.url, a.max_chars));
TOOL_REGISTRY.set("write_file", (a) => toolWriteFile(a.path, a.content));
TOOL_REGISTRY.set("replace_lines", (a) => toolReplaceLines(a.path, a.start, a.end, a.content));
TOOL_REGISTRY.set("insert_lines", (a) => toolInsertLines(a.path, a.after_line, a.content));
TOOL_REGISTRY.set("edit_file", (a) => toolEditFile(a.path, a.old_text, a.new_text));
TOOL_REGISTRY.set("list_files", (a) => toolListFiles(a.path));
TOOL_REGISTRY.set("run_command", (a) => toolRunCommand(a.command, a.timeout));
TOOL_REGISTRY.set("search_files", (a) => toolSearchFiles(a.pattern, a.glob));
TOOL_REGISTRY.set("web_search", (a) => toolWebSearch(a.query));
TOOL_REGISTRY.set("todo", (a) => toolTodo(a.items));
TOOL_REGISTRY.set("git_status", () => toolGitStatus());
TOOL_REGISTRY.set("git_diff", (a) => toolGitDiff({ staged: a.staged, path: a.path, stat: a.stat }));
TOOL_REGISTRY.set("git_log", (a) => toolGitLog(a.limit));

// ── Динамическое расширение (MCP) ──────────────────────────────────────────

export function registerTools(
  schemas: ChatCompletionTool[],
  handler: (toolName: string, args: Record<string, any>) => Promise<string>,
): void {
  for (const schema of schemas) {
    const name = schema.function?.name;
    if (!name || TOOL_REGISTRY.has(name)) continue; // не перетираем встроенные
    TOOL_SCHEMAS.push(schema);
    TOOL_REGISTRY.set(name, (args) => handler(name, args));
  }
}

export const registerMcpTools = registerTools;
