import { strict as assert } from "node:assert";
import { test, mock } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BedrockRuntimeClient, type ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import { attachmentBlocks, extractFieldsAndAssetsFromFiles } from "../src/lib/llm";
import { runTemplateAgent } from "../src/lib/agents/template-agent";
import type { Template } from "../src/lib/types";
import { POST as generateTemplate } from "../src/app/api/templates/generate/route";
import { POST as tweakTemplate } from "../src/app/api/templates/tweak/route";

test("Bedrock extraction and field edits use only supplied files and declared fields", async () => {
  const temp = await mkdtemp(join(tmpdir(), "doc-bedrock-test-"));
  const file = { filename: "spec.txt", path: join(temp, "spec.txt") };
  const image = { filename: "image.png", path: join(temp, "image.png") };
  const fields = [{ name: "voltage", type: "number", description: "Supply voltage" }] as const;
  const template: Template = { id: "unit", name: "Example", canvas: { width: 10, height: 10 }, fonts: [],
    fields: [...fields], assetSlots: [{ name: "photo", kind: "photo", description: "Product image" }] };
  const replies: unknown[] = [
    { fields: { voltage: 230 }, assets: { photo: 1 } },
    { action: "edit", message: "Updated voltage", changes: [{ field: "voltage", valueJson: "120" }] },
    { action: "edit", message: "", changes: [{ field: "unknown", valueJson: "5" }] },
    { fields: { voltage: 1 }, assets: { photo: 3 } },
  ];
  const requests: ConverseCommand[] = [];
  const send = mock.method(BedrockRuntimeClient.prototype, "send", async (command: ConverseCommand) => {
    requests.push(command);
    return { stopReason: "tool_use", output: { message: { content: [{ toolUse: { name: "return_result", input: replies.shift() } }] } } };
  });
  const oldModel = process.env.BEDROCK_DOCUMENT_MODEL_ID;
  process.env.BEDROCK_DOCUMENT_MODEL_ID = "fixture-profile";
  try {
    await writeFile(file.path, "230 V");
    await writeFile(image.path, Buffer.from("image fixture"));
    const extracted = await extractFieldsAndAssetsFromFiles(template, [file], [image]);
    assert.deepEqual(extracted, { fields: { voltage: 230 }, assets: { photo: image.path } });
    const blocks = requests[0].input.messages![0].content!;
    assert.equal(blocks[1].document?.name, "Source 1");
    assert.equal(blocks[3].image?.format, "png");
    const edit = await runTemplateAgent("set voltage to 120", extracted.fields, template.fields);
    assert.deepEqual({ ...edit.fieldUpdates }, { voltage: 120 });
    await assert.rejects(runTemplateAgent("edit", extracted.fields, template.fields), /unknown field/);
    await assert.rejects(extractFieldsAndAssetsFromFiles(template, [], [image]), /Invalid image selection/);
    await assert.rejects(attachmentBlocks(Array(6).fill(file), []), /at most five/);
    assert.equal((await generateTemplate()).status, 503);
    assert.equal((await tweakTemplate()).status, 503);
    assert.equal(send.mock.calls.length, 4);
  } finally {
    send.mock.restore();
    if (oldModel === undefined) delete process.env.BEDROCK_DOCUMENT_MODEL_ID;
    else process.env.BEDROCK_DOCUMENT_MODEL_ID = oldModel;
    await rm(temp, { recursive: true, force: true });
  }
});


test("document access denies browser and API requests unless the dedicated credential is valid", () => {
  const old = process.env.DOCUMENT_GENERATOR_ACCESS_TOKEN;
  const req = (url: string, auth?: string) => new NextRequest(url, { headers: auth ? { Authorization: auth } : {} });
  try {
    delete process.env.DOCUMENT_GENERATOR_ACCESS_TOKEN;
    assert.equal(proxy(req("https://example.test/api/jobs")).status, 503);
    process.env.DOCUMENT_GENERATOR_ACCESS_TOKEN = "fixture-access";
    assert.equal(proxy(req("https://example.test/")).status, 401);
    assert.equal(proxy(req("https://example.test/api/jobs/stream", "Bearer incorrect")).status, 401);
    assert.equal(proxy(req("https://example.test/api/jobs", "Bearer fixture-access")).headers.get("x-middleware-next"), "1");
    const basic = Buffer.from("document:fixture-access").toString("base64");
    assert.equal(proxy(req("https://example.test/", `Basic ${basic}`)).headers.get("x-middleware-next"), "1");
  } finally {
    if (old === undefined) delete process.env.DOCUMENT_GENERATOR_ACCESS_TOKEN;
    else process.env.DOCUMENT_GENERATOR_ACCESS_TOKEN = old;
  }
});
