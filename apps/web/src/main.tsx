import "./csp-nonce";
import { QueryClient } from "@tanstack/query-core";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { stockFeatures } from "@tanstack/table-core";
import { i18n } from "./i18n";
import { router } from "./app-router";
import "./index.css";
import { ApiError } from "./shared/api/http";

const tableFeatures = { ...stockFeatures };
if (i18n.language !== "es-CL" || Object.keys(tableFeatures).length === 0) {
  throw new Error("locale or table features are missing");
}
const FIRST_SERVER_ERROR = 500;
const MAX_RETRIES = 3;
// A 4xx answer will not change on retry: show its es-CL state at once (spec 019 FR-007).
const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: (failures, error) => !(error instanceof ApiError && error.status < FIRST_SERVER_ERROR) && failures < MAX_RETRIES } },
});

const root = document.getElementById("root");
if (!root) {
  throw new Error("missing #root");
}
createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
