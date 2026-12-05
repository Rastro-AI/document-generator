# Document Generator

Use Bedrock Converse for document extraction, image matching and field edits. Route every model request through `src/lib/bedrock.ts`. Uploaded documents and images are passed directly to the selected model. Macro-enabled workbooks are converted to XLSX without executing macros.

Set a dedicated random `DOCUMENT_GENERATOR_ACCESS_TOKEN` for this internal deployment. All pages and API operations require it. Browser users authenticate using HTTP Basic with username `document` and that token as the password. API clients may use a Bearer token. An unset token disables the app. Never use a model or cloud credential as the access token.

Set `BEDROCK_DOCUMENT_MODEL_ID` to an approved model or inference profile that supports documents, images and forced tool use. Set `AWS_REGION` to its region. On Vercel, set `AWS_ROLE_ARN` to a role scoped to the production project’s OIDC subject and chosen model. Protect all production domains before granting the role inference permissions.

Template creation from PDF and AI layout edits return HTTP 503 pending a sandboxed design implementation. Existing templates can be filled, edited manually and rendered. Legacy hosted interpreter sessions are unused.

## Template System

Templates are stored as TSX files with a `render()` function:

```tsx
export function render(
  fields: Record<string, string | number | null>,
  assets: Record<string, string>,
  templateRoot: string
): React.ReactElement {
  return (
    <Document>
      <Page size="LETTER">
        <Text>{fields.PRODUCT_NAME}</Text>
        ...
      </Page>
    </Document>
  );
}
```

### Dynamic Template Compilation

Job-specific templates are dynamically compiled at render time using esbuild:

```typescript
// Compile TSX to JS at runtime
const result = await esbuild.transform(templateCode, {
  loader: "tsx",
  target: "es2020",
  format: "cjs",
});

// Inject React PDF dependencies
const moduleWrapper = new Function(
  "__React__",
  "__ReactPDF__",
  moduleCode
);

const renderFn = moduleWrapper(React, ReactPDF);
```

## API Endpoints

| Endpoint | Method | Purpose |
|----------|--------|---------|
| `/api/templates` | GET | List available templates |
| `/api/jobs` | POST | Create job + extract fields |
| `/api/jobs/[id]` | GET/PUT | Read/update job |
| `/api/jobs/[id]/render` | POST | Generate PDF |
| `/api/jobs/[id]/pdf` | GET | Stream PDF |
| `/api/jobs/[id]/chat` | POST | Chat field editing (auto/fields) |

## File Storage

```
jobs/
  {uuid}/
    job.json         # Job state + extracted fields
    template.tsx     # Job-local template copy (for design edits)
    assets/          # Uploaded images
    source.xlsx      # Original upload
    output.pdf       # Generated PDF

templates/
  sunco-spec-v1/
    template.json    # Field schema
    template.tsx     # React PDF component (source)
```
