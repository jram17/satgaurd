import Anthropic from "@anthropic-ai/sdk";
import { buildChainClient } from "./chain.js";
import { SYSTEM_PROMPT } from "./prompt.js";
import { TOKEN_A, TOKEN_B } from "./abis.js";

const TOOL: Anthropic.Tool = {
  name: "submit_transaction",
  description:
    "Submit a transaction through the SatGuard policy guard on Tachi Signet. " +
    "Returns status ('allowed' or 'rejected'), the transaction hash, and the decoded " +
    "guard event (AllowedExecution or PolicyViolation with its on-chain reason string).",
  input_schema: {
    type: "object" as const,
    properties: {
      target: {
        type: "string",
        description: "Contract address to call (e.g. MockDEX address).",
      },
      function_signature: {
        type: "string",
        description: "Solidity function signature e.g. 'swap(address,address,uint256)'",
      },
      args: {
        type: "array",
        items: { type: "string" },
        description:
          "Ordered args matching the signature. Addresses as 0x-hex, numbers as decimal strings.",
      },
    },
    required: ["target", "function_signature", "args"],
  },
};

const COLORS = {
  reset: "\x1b[0m",
  cyan: "\x1b[36m",
  green: "\x1b[32m",
  red: "\x1b[31m",
  yellow: "\x1b[33m",
  dim: "\x1b[2m",
};

export async function runAgent(goal: string) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const chain = buildChainClient();

  const messages: Anthropic.MessageParam[] = [
    { role: "user", content: goal },
  ];

  console.log(`\n${COLORS.yellow}━━━ GOAL ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${COLORS.reset}`);
  console.log(goal);
  console.log(`${COLORS.yellow}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${COLORS.reset}\n`);

  for (let turn = 0; turn < 8; turn++) {
    const resp = await client.messages.create({
      model: "claude-opus-4-5",
      max_tokens: 1024,
      system: SYSTEM_PROMPT(process.env.DEX_ADDR!),
      tools: [TOOL],
      messages,
    });

    // print Claude's reasoning
    for (const block of resp.content) {
      if (block.type === "text" && block.text.trim()) {
        console.log(`${COLORS.cyan}[Claude]${COLORS.reset} ${block.text.trim()}\n`);
      }
    }

    if (resp.stop_reason !== "tool_use") break;

    // process all tool calls this turn
    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const block of resp.content) {
      if (block.type !== "tool_use") continue;

      const { target, function_signature, args } = block.input as {
        target: string;
        function_signature: string;
        args: string[];
      };

      console.log(
        `${COLORS.dim}[tool]${COLORS.reset} ${function_signature}(${args.join(", ")})` +
        ` → ${target}`
      );

      const result = await chain.execute(target, function_signature, args);

      if (result.status === "allowed") {
        console.log(
          `${COLORS.green}✅ ALLOWED${COLORS.reset}  tx: ${result.txHash}\n` +
          `${COLORS.dim}   event: AllowedExecution | gasUsed: ${result.gasUsed}${COLORS.reset}\n`
        );
      } else {
        console.log(
          `${COLORS.red}❌ REJECTED${COLORS.reset} tx: ${result.txHash ?? "none"}\n` +
          `${COLORS.dim}   event: PolicyViolation | reason: ${result.reason}${COLORS.reset}\n`
        );
      }

      toolResults.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: JSON.stringify(result),
      });
    }

    messages.push({ role: "assistant", content: resp.content });
    messages.push({ role: "user", content: toolResults });
  }

  console.log(`${COLORS.yellow}━━━ DONE ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${COLORS.reset}\n`);
}
