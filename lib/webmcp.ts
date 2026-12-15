import { QuoteInput, Quote } from "./quote";
import {
  buildEstimateResult,
  ESTIMATE_TOOL_INPUT_SCHEMA,
  getRateMethodology,
} from "./estimate-tools";

interface Tool {
  name: string;
  description: string;
  inputSchema: object;
  annotations: { readOnlyHint: boolean; consequentialHint: boolean };
  execute: (input: QuoteInput) => Promise<string>;
}

interface ModelContext {
  registerTool: (
    tool: Tool,
    options?: { signal: AbortSignal },
  ) => void | Promise<void>;
  unregisterTool?: (name: string) => void;
}

export function registerCalculatorTools(
  onQuote: (quote: Quote) => void,
  onError: () => void = () => {},
) {
  const context =
    (document as Document & { modelContext?: ModelContext }).modelContext ??
    (navigator as Navigator & { modelContext?: ModelContext }).modelContext;
  if (!context) return () => {};
  const controller = new AbortController();
  const tools: Tool[] = [
    {
      name: "calculate_estimate",
      description:
        "Estimate Queensland QBCC home warranty premium and QLeave levy. Updates the visible calculator only; does not buy insurance, lodge, email or save personal information. Multiple dwellings assume equal values and eligibility for notional pricing.",
      inputSchema: ESTIMATE_TOOL_INPUT_SCHEMA,
      annotations: { readOnlyHint: false, consequentialHint: false },
      execute: async (input) => {
        const result = buildEstimateResult(input);
        onQuote(result);
        return JSON.stringify(result);
      },
    },
    {
      name: "get_rate_methodology",
      description:
        "Read the rate sources, version and assumptions used by this estimator.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, consequentialHint: false },
      execute: async () => JSON.stringify(getRateMethodology()),
    },
  ];
  for (const tool of tools) {
    try {
      Promise.resolve(
        context.registerTool(tool, { signal: controller.signal }),
      ).catch(onError);
    } catch {
      onError();
    }
  }
  return () => {
    controller.abort();
    for (const tool of tools) context.unregisterTool?.(tool.name);
  };
}
