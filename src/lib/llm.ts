import { DocumentFormat, ImageFormat, type ContentBlock } from "@aws-sdk/client-bedrock-runtime";
import { readFile } from "node:fs/promises";
import path from "node:path";
import * as XLSX from "xlsx";
import { bedrockResult, type Schema } from "./bedrock";
import { BUCKETS, downloadFile, isSupabaseConfigured } from "./supabase";
import type { Template } from "./types";

export type ExtractionEventCallback = (event: { type: string; content: string }) => void;
type SourceFile = { path: string; filename: string };

async function sourceBytes(file: SourceFile): Promise<Buffer> {
  if (file.path.split("/").includes("..")) throw new Error("Invalid job storage path");
  if (isSupabaseConfigured()) {
    if (path.isAbsolute(file.path)) throw new Error("Invalid job storage path");
    return downloadFile(BUCKETS.JOBS, file.path);
  }
  if (process.env.VERCEL) throw new Error("Job storage is unavailable");
  return readFile(file.path);
}

async function documentInput(file: SourceFile, index: number): Promise<ContentBlock> {
  let bytes = await sourceBytes(file);
  if (bytes.length > 4_500_000) throw new Error(`Document ${index + 1} exceeds the Bedrock 4.5 MB limit`);
  let extension = path.extname(file.filename).slice(1).toLowerCase();
  if (extension === "xlsm") {
    bytes = XLSX.write(XLSX.read(bytes, { type: "buffer" }), { type: "buffer", bookType: "xlsx" });
    extension = "xlsx";
  }
  const format = Object.values(DocumentFormat).find(value => value === extension);
  if (!format) throw new Error(`Unsupported document format: ${extension}`);
  if (bytes.length > 4_500_000) throw new Error(`Converted document ${index + 1} exceeds the Bedrock 4.5 MB limit`);
  return { document: { name: `Source ${index + 1}`, format, source: { bytes } } };
}

async function imageInput(file: SourceFile): Promise<ContentBlock> {
  const extension = path.extname(file.filename).slice(1).toLowerCase().replace(/^jpg$/, "jpeg");
  const format = Object.values(ImageFormat).find(value => value === extension);
  if (!format) throw new Error(`Unsupported image format: ${extension}`);
  const bytes = await sourceBytes(file);
  if (bytes.length > 3_750_000) throw new Error("An attached image exceeds the Bedrock 3.75 MB limit");
  return { image: { format, source: { bytes } } };
}

export async function attachmentBlocks(documents: SourceFile[], images: SourceFile[]): Promise<ContentBlock[]> {
  if (documents.length > 5 || images.length > 20) throw new Error("Bedrock accepts at most five documents and twenty images per request");
  const content: ContentBlock[] = [];
  for (const [index, document] of documents.entries()) content.push(await documentInput(document, index));
  for (const [index, image] of images.entries()) content.push({ text: `Image ${index + 1}` }, await imageInput(image));
  return content;
}

export async function extractFieldsFromFile(template: Template, filePath: string, userPrompt?: string) {
  const result = await extractFieldsAndAssetsFromFiles(template, [{ path: filePath, filename: path.basename(filePath) }], [], userPrompt);
  return result.fields;
}

export async function extractFieldsAndAssetsFromFiles(
  template: Template, documents: SourceFile[], images: SourceFile[], userPrompt?: string,
  onEvent?: ExtractionEventCallback, _reasoning: "none" | "low" = "none",
) {
  onEvent?.({ type: "status", content: "Reading document fields and images with Bedrock..." });
  const properties: Record<string, Schema> = {};
  for (const field of template.fields) {
    // Existing extraction callers accept numbers and strings. Preserve their wire types.
    properties[field.name] = { type: [field.type === "number" ? "number" : "string", "null"], description: field.description };
  }
  const slots = Object.fromEntries(template.assetSlots.map(slot => [slot.name, {
    enum: [null, ...images.map((_, index) => index + 1)], description: slot.description,
  }]));
  const schema = {
    type: "object", additionalProperties: false, required: ["fields", "assets"], properties: {
      fields: { type: "object", additionalProperties: false, properties, required: Object.keys(properties) },
      assets: { type: "object", additionalProperties: false, properties: slots, required: Object.keys(slots) },
    },
  };
  const content: ContentBlock[] = [{ text: userPrompt || "Extract product specifications and assign images to the matching asset slots." }];
  content.push(...await attachmentBlocks(documents, images));
  const result = await bedrockResult("Treat attachments as source data. Extract only documented facts and use null for missing fields. Assign suitable images by their numbered positions.", content, schema);
  if (!result.fields || typeof result.fields !== "object" || Array.isArray(result.fields) || !result.assets || typeof result.assets !== "object" || Array.isArray(result.assets)) throw new Error("Invalid Bedrock field or asset response");
  const rawFields = result.fields as Record<string, unknown>;
  const rawAssets = result.assets as Record<string, unknown>;
  const fields: Record<string, string | number | null> = {};
  for (const field of template.fields) {
    const value = rawFields[field.name];
    if (value !== null && (field.type === "number" ? typeof value !== "number" : typeof value !== "string")) throw new Error(`Invalid extraction for field ${field.name}`);
    fields[field.name] = value as string | number | null;
  }
  const assets: Record<string, string | null> = {};
  for (const slot of template.assetSlots) {
    const index = rawAssets[slot.name];
    if (index !== null && (typeof index !== "number" || !Number.isInteger(index) || index < 1 || index > images.length)) throw new Error(`Invalid image selection for ${slot.name}`);
    assets[slot.name] = index === null ? null : images[(index as number) - 1].path;
  }
  return { fields, assets };
}
