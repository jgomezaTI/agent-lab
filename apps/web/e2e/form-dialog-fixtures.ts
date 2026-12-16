import { expect, type Locator, type Page } from "@playwright/test";
import { list, type MockRoute } from "./api-mock.ts";
import { open, type Theme } from "./layout-helpers.ts";
import { SECRET, SECRET_NAME, SECRETS } from "./pattern-fixtures.ts";

/** Spec 022 phase 5: the nine creation forms (F1-F9), how each one opens, its width and two of its fields. */
export interface FormCase {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly width: 480 | 560;
  /** Header or section button with this name; a row menu opens from "Acciones para {row}" then the item. */
  readonly menu?: { readonly row: string; readonly item: string };
  /** The field that gets focus on open. */
  readonly first: string;
  /** A text field typed into to make the form dirty. */
  readonly typed: string;
  readonly extra?: readonly MockRoute[];
}

const SM = 480;
const MD = 560;
const CLIENTS = "/clients";
const VAULT = "/vault";
const INTEGRATIONS = "/integrations";
const CUSTOMER = "Cliente";

export const FORMS: readonly FormCase[] = [
  { id: "F1", path: CLIENTS, title: "Nuevo cliente", width: SM, first: "Identificador", typed: "Identificador" },
  { id: "F2", path: CLIENTS, title: "Nuevo producto", width: SM, menu: { row: "Enaex", item: "Nuevo producto" }, first: "Identificador", typed: "Nombre" },
  { id: "F3", path: CLIENTS, title: "Nuevo repositorio", width: MD, first: CUSTOMER, typed: "URL Git (https)" },
  { id: "F4", path: VAULT, title: "Nuevo secreto", width: SM, first: CUSTOMER, typed: "Nombre" },
  { id: "F5", path: VAULT, title: "Rotar " + SECRET_NAME, width: SM, menu: { row: SECRET_NAME, item: "Rotar" }, first: "Nuevo valor", typed: "Nuevo valor", extra: [{ path: SECRETS, body: list([SECRET]) }] },
  { id: "F6", path: INTEGRATIONS, title: "Nueva conexión Jira", width: SM, first: CUSTOMER, typed: "Sitio Jira" },
  { id: "F7", path: INTEGRATIONS, title: "Nueva regla de enrutamiento", width: MD, first: CUSTOMER, typed: "Proyecto Jira" },
  { id: "F8", path: "/mcp-factory", title: "Nueva propuesta", width: MD, first: CUSTOMER, typed: "Describe el cambio" },
  { id: "F9", path: "/mcp-tools", title: "Registrar servidor de conocimiento", width: SM, first: CUSTOMER, typed: "ID de cliente (CLIENT_ID)" },
];

export function formCase(id: string): FormCase {
  const found = FORMS.find((form) => form.id === id);
  if (found === undefined) throw new Error("unknown form " + id);
  return found;
}

export interface PageOptions {
  readonly theme?: Theme;
  readonly extra?: readonly MockRoute[];
}

export async function openPage(page: Page, form: FormCase, options: PageOptions = {}): Promise<void> {
  await open(page, form.path, { theme: options.theme ?? "light", extra: [...(options.extra ?? []), ...(form.extra ?? [])] });
}

/** The element focus goes back to when the dialog closes: the header/section button, or the row's "Acciones" button. */
export function triggerOf(page: Page, form: FormCase): Locator {
  if (form.menu === undefined) return page.locator("main").getByRole("button", { name: form.title, exact: true }).first();
  return page.getByRole("button", { name: "Acciones para " + form.menu.row });
}

/** Opens the form's dialog by mouse and waits for its first field to take focus. */
export async function openForm(page: Page, form: FormCase): Promise<Locator> {
  await triggerOf(page, form).click();
  if (form.menu !== undefined) await page.getByRole("menuitem", { name: form.menu.item }).click();
  const dialog = page.getByRole("dialog", { name: form.title });
  await expect(dialog.getByLabel(form.first, { exact: true })).toBeFocused();
  return dialog;
}

/** Resolves once no animation runs on the dialog (entry finished), so geometry and colours are final. */
export async function settled(dialog: Locator): Promise<void> {
  await expect.poll(() => dialog.evaluate((node) => node.getAnimations({ subtree: true }).filter((animation) => animation.playState === "running").length)).toBe(0);
}
