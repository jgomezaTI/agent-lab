import type { CustomerView, ProductView } from "@agentlab/contracts/clients";
import type { ReactElement } from "react";
import { useTranslation } from "react-i18next";
import { FormDialog } from "../../../shared/components/form-dialog";
import type { FormDialogState } from "../../../shared/hooks/use-form-dialog";
import { Can } from "../../auth/index";
import { McpProvisioningForm } from "./mcp-provisioning-form";
import type { ConnectRepositoryHandler } from "./products-section";

/** Modal wrapper for Spec 025 MCP provisioning with conflict/partial-failure handoff to "Nuevo repositorio". */
export function McpProvisioningDialog({
  dialog,
  product,
  customers,
  onConnectExisting,
  getTrigger,
}: {
  readonly dialog: FormDialogState;
  readonly product: ProductView | null;
  readonly customers: readonly CustomerView[];
  readonly onConnectExisting: ConnectRepositoryHandler;
  readonly getTrigger?: (() => HTMLElement | null) | undefined;
}): ReactElement {
  const { t } = useTranslation();
  const customer = product === null ? undefined : customers.find((item) => item.id === product.customerId);
  const handleConnectExisting = (gitUrl: string): void => {
    if (product === null) return;
    const trigger = getTrigger?.() ?? null;
    dialog.afterClose.arm(() => {
      onConnectExisting(
        { customerId: product.customerId, productId: product.id, repoRole: "mcp_server", gitUrl },
        trigger,
      );
    });
    dialog.close();
  };
  return (
    <Can I="repositorios:provisionar" a="all">
      <FormDialog
        dialog={dialog}
        title={t("mcpProvisioning.title")}
        description={t("mcpProvisioning.description")}
        size="md"
        entity="mcpRepositoryProvisioned"
      >
        {product === null ? null : (
          <McpProvisioningForm
            key={product.id}
            product={product}
            customer={customer}
            onConnectExisting={handleConnectExisting}
          />
        )}
      </FormDialog>
    </Can>
  );
}
