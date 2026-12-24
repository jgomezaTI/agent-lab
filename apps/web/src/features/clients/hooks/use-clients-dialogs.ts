import type { CustomerView, ProductView, RepositoryView } from "@agentlab/contracts/clients";
import { useCallback, useRef, useState } from "react";
import { useFormDialog } from "../../../shared/hooks/use-form-dialog";
import type { ConnectRepositoryHandler, ProvisionMcpHandler, RepositoryPrefill } from "../components/products-section";
import type { OpenEditRepo } from "../components/repository-actions";

export type OpenProduct = (trigger: HTMLElement | null, customerId: string) => void;
/** Opens "Configurar MCP" for one client (spec 024 FR-003). */
export type OpenMcpConfig = (trigger: HTMLElement | null, customer: CustomerView) => void;

export interface ClientsDialogsState {
  readonly customer: ReturnType<typeof useFormDialog>;
  readonly mcpConfig: ReturnType<typeof useFormDialog>;
  readonly product: ReturnType<typeof useFormDialog>;
  readonly repository: ReturnType<typeof useFormDialog>;
  readonly editRepo: ReturnType<typeof useFormDialog>;
  readonly mcpProvisioning: ReturnType<typeof useFormDialog>;
  readonly productCustomerId: string;
  readonly configuringCustomer: CustomerView | null;
  readonly repoPrefill: RepositoryPrefill | undefined;
  readonly repoFormKey: number;
  readonly editingRepo: RepositoryView | null;
  readonly provisioningProduct: ProductView | null;
  readonly openProduct: OpenProduct;
  readonly openMcpConfig: OpenMcpConfig;
  readonly connectRepository: ConnectRepositoryHandler;
  readonly openBlankRepository: (trigger: HTMLElement | null) => void;
  readonly openEditRepo: OpenEditRepo;
  readonly openProvisionMcp: ProvisionMcpHandler;
  readonly getProvisioningTrigger: () => HTMLElement | null;
}

export function useClientsDialogs(): ClientsDialogsState {
  const customer = useFormDialog("customer");
  const mcpConfig = useFormDialog("customer-mcp-config");
  const product = useFormDialog("product");
  const repository = useFormDialog("repository");
  const editRepo = useFormDialog("edit-repository");
  const mcpProvisioning = useFormDialog("mcp-provisioning");

  // Kept after close so the dialog content/title does not flicker during exit animation (spec 022 plan 5.4).
  const [productCustomerId, setProductCustomerId] = useState("");
  const [configuringCustomer, setConfiguringCustomer] = useState<CustomerView | null>(null);
  const [repoPrefill, setRepoPrefill] = useState<RepositoryPrefill | undefined>(undefined);
  const [repoFormKey, setRepoFormKey] = useState(0);
  const [editingRepo, setEditingRepo] = useState<RepositoryView | null>(null);
  const [provisioningProduct, setProvisioningProduct] = useState<ProductView | null>(null);
  const provisioningTriggerRef = useRef<HTMLElement | null>(null);

  const { open: openProductDialog } = product;
  const openProduct = useCallback<OpenProduct>((trigger, customerId) => {
    setProductCustomerId(customerId);
    openProductDialog(trigger);
  }, [openProductDialog]);

  const { open: openMcpDialog } = mcpConfig;
  const openMcpConfig = useCallback<OpenMcpConfig>((trigger, selected) => {
    setConfiguringCustomer(selected);
    openMcpDialog(trigger);
  }, [openMcpDialog]);

  const { open: openRepoDialog } = repository;
  const connectRepository = useCallback<ConnectRepositoryHandler>((prefill, trigger) => {
    setRepoPrefill(prefill);
    setRepoFormKey((current) => current + 1);
    openRepoDialog(trigger);
  }, [openRepoDialog]);

  const openBlankRepository = useCallback((trigger: HTMLElement | null) => {
    setRepoPrefill(undefined);
    setRepoFormKey((current) => current + 1);
    openRepoDialog(trigger);
  }, [openRepoDialog]);

  const { open: openEditRepoDialog } = editRepo;
  const openEditRepo = useCallback<OpenEditRepo>((repo, trigger) => {
    setEditingRepo(repo);
    openEditRepoDialog(trigger);
  }, [openEditRepoDialog]);

  const { open: openProvisionDialog } = mcpProvisioning;
  const openProvisionMcp = useCallback<ProvisionMcpHandler>((selectedProduct, trigger) => {
    provisioningTriggerRef.current = trigger;
    setProvisioningProduct(selectedProduct);
    openProvisionDialog(trigger);
  }, [openProvisionDialog]);
  const getProvisioningTrigger = useCallback(() => provisioningTriggerRef.current, []);

  return {
    customer, mcpConfig, product, repository, editRepo, mcpProvisioning,
    productCustomerId, configuringCustomer, repoPrefill, repoFormKey, editingRepo, provisioningProduct,
    openProduct, openMcpConfig, connectRepository, openBlankRepository, openEditRepo, openProvisionMcp, getProvisioningTrigger,
  };
}
