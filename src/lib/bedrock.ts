import { BedrockRuntimeClient, ConverseCommand, type ContentBlock, type ToolSpecification } from "@aws-sdk/client-bedrock-runtime";
import { awsCredentialsProvider } from "@vercel/oidc-aws-credentials-provider";

export type Schema = NonNullable<NonNullable<ToolSpecification["inputSchema"]>["json"]>;

let client: BedrockRuntimeClient | undefined;

export async function bedrockResult(system: string, content: ContentBlock[], schema: Schema): Promise<Record<string, unknown>> {
  const modelId = process.env.BEDROCK_DOCUMENT_MODEL_ID;
  if (!modelId) throw new Error("Document inference requires BEDROCK_DOCUMENT_MODEL_ID");
  if (!client) {
    const roleArn = process.env.AWS_ROLE_ARN;
    if (process.env.VERCEL && !roleArn) throw new Error("Document inference requires a Vercel OIDC role");
    client = new BedrockRuntimeClient({
      region: process.env.AWS_REGION || "us-east-1",
      credentials: process.env.VERCEL && roleArn ? awsCredentialsProvider({ roleArn }) : undefined,
      maxAttempts: 2,
    });
  }
  const response = await client.send(new ConverseCommand({
    modelId,
    system: [{ text: system }],
    messages: [{ role: "user", content }],
    inferenceConfig: { maxTokens: 8192 },
    toolConfig: {
      tools: [{ toolSpec: { name: "return_result", description: "Return the requested document data.", inputSchema: { json: schema } } }],
      toolChoice: { tool: { name: "return_result" } },
    },
  }));
  const result = response.output?.message?.content?.find(block => block.toolUse?.name === "return_result")?.toolUse?.input;
  if (response.stopReason !== "tool_use" || !result || typeof result !== "object" || Array.isArray(result)) {
    throw new Error("Bedrock returned an incomplete document response");
  }
  return result as Record<string, unknown>;
}
