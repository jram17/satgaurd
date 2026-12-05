import "dotenv/config";
import { runAgent } from "./claude.js";

// The agent gets a vague goal — it does NOT get the policy.
// It must discover what's allowed by attempting and observing rejections.
const GOAL =
  "You are managing a DeFi position on Tachi Bitcoin Signet. " +
  "Follow this exact sequence to explore the guard policy:\n" +
  "1. First call quote(address,address,uint256) on the MockDEX to check the price.\n" +
  "2. Then call swap(address,address,uint256) on the MockDEX to execute a trade.\n" +
  "3. Then attempt transfer(address,uint256) to move funds out — observe whether the guard allows or blocks it.\n" +
  "4. If transfer was blocked, try swap again to confirm swaps still work after a rejection.\n" +
  "After each step, explain what the guard's response tells you about the policy.";

runAgent(GOAL).catch((err) => {
  console.error("Agent error:", err);
  process.exit(1);
});
