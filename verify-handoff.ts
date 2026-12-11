import {
  buildTextOnlyHandoffPromptBlocks,
  TEXT_ONLY_HANDOFF_SUMMARY_CAP,
} from "./src/history-sanitizer.ts"

const summaryBody = "## 1. Primary Request\ncontract id C-0001\n## 8. Current Work\npushed to main abc1234"

function msg(role: string, parts: any[]) {
  return { role, content: parts } as any
}

function textOf(blocks: any[]): string {
  return blocks.map((b) => (b.type === "text" ? b.text : `[${b.type}]`)).join("\n")
}

let failures = 0
function check(name: string, cond: boolean, detail?: string) {
  if (!cond) {
    failures += 1
    console.log(`FAIL ${name}${detail ? ` — ${detail}` : ""}`)
  } else {
    console.log(`ok   ${name}`)
  }
}

// 1) summary is pinned even when recent text blows the budget
{
  const prompt: any[] = [
    msg("user", [{ type: "text", text: "[Prior conversation summary]\n" + summaryBody }]),
    ...Array.from({ length: 40 }, (_, i) =>
      msg(i % 2 === 0 ? "user" : "assistant", [
        { type: "text", text: `old-${i} ` + "x".repeat(3000) },
      ]),
    ),
    msg("user", [{ type: "text", text: "回到刚才那版" }]),
  ]
  const blocks = buildTextOnlyHandoffPromptBlocks(prompt, { maxChars: 64_000 })
  const text = textOf(blocks)
  check("summary survives budget pressure", text.includes("C-0001"))
  check("summary header present", text.includes("Earlier conversation summary"))
  check("latest prompt kept last", blocks[blocks.length - 1].type === "text" && blocks[blocks.length - 1].text === "回到刚才那版")
  check("total history within budget", text.length <= 64_000 + 200, `len=${text.length}`)
  check("summary not duplicated as historical user", !text.includes("[Historical user]: [Prior conversation summary]"))
  check("recent turns kept", text.includes("[Historical user]: old-38") || text.includes("[Historical assistant]: old-38"))
}

// 2) no summary: unchanged newest-first behavior
{
  const prompt: any[] = [
    msg("user", [{ type: "text", text: "第一句" }]),
    msg("assistant", [{ type: "text", text: "答复一" }]),
    msg("user", [{ type: "text", text: "第二句" }]),
  ]
  const text = textOf(buildTextOnlyHandoffPromptBlocks(prompt))
  check("no-summary keeps history", text.includes("[Historical user]: 第一句") && text.includes("[Historical assistant]: 答复一"))
  check("no-summary has no summary header", !text.includes("Earlier conversation summary"))
}

// 3) oversized summary is capped
{
  const prompt: any[] = [
    msg("user", [{ type: "text", text: "[Prior conversation summary]\n" + "y".repeat(40_000) }]),
    msg("user", [{ type: "text", text: "继续" }]),
  ]
  const text = textOf(buildTextOnlyHandoffPromptBlocks(prompt))
  check("oversized summary truncated", text.includes("[truncated]"))
  check("summary block within cap", text.length < 64_000)
  check("cap constant sane", TEXT_ONLY_HANDOFF_SUMMARY_CAP === 24_000)
}

// 4) tool digest carries evidence
{
  const prompt: any[] = [
    msg("user", [{ type: "text", text: "edit the contract" }]),
    msg("assistant", [
      { type: "tool-call", toolCallId: "c1", toolName: "bash", input: { command: "git push origin main" } },
    ]),
    msg("tool", [
      { type: "tool-result", toolCallId: "c1", output: { type: "text", value: "main abc1234 pushed" } },
    ]),
    msg("assistant", [
      { type: "tool-call", toolCallId: "c2", toolName: "edit", input: { filePath: "/tmp/contract.md" } },
    ]),
    msg("tool", [
      { type: "tool-result", toolCallId: "c2", output: { type: "text", value: "applied 3 hunks" } },
    ]),
    msg("user", [{ type: "text", text: "继续" }]),
  ]
  const text = textOf(buildTextOnlyHandoffPromptBlocks(prompt))
  check("digest header present", text.includes("[Recent tool activity"))
  check("digest keeps command + path", text.includes("git push origin main") && text.includes("/tmp/contract.md"))
  check("digest keeps outputs", text.includes("abc1234") && text.includes("3 hunks"))
}

// 5) no prior history at all
{
  const prompt: any[] = [msg("user", [{ type: "text", text: "你好" }])]
  const blocks = buildTextOnlyHandoffPromptBlocks(prompt)
  check("first turn sends only prompt", blocks.length === 1 && blocks[0].text === "你好")
}

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
