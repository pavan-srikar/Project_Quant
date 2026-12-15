import { request } from "./request";

export interface ChartTemplateContent {
  version: 1;
  /** Snapshot of the TEMPLATE_PREF_KEYS subset of ChartPreferences. */
  prefs: Record<string, string | boolean>;
  indicators: string[];
  plugins: string[];
}

export interface ChartTemplate {
  id: string;
  name: string;
  layoutType: string;
  isDefault: boolean;
  panels: ChartTemplateContent[];
  updatedAt: string;
}

export const chartTemplatesApi = {
  list: () => request<ChartTemplate[]>("/persistence/chart-templates"),

  /** Upserts by name (unique per user). */
  save: (name: string, content: ChartTemplateContent, isDefault = false) => {
    const template: ChartTemplate = {
      id: crypto.randomUUID(),
      name,
      layoutType: "SINGLE",
      isDefault,
      panels: [content],
      updatedAt: new Date().toISOString(),
    };
    return request<ChartTemplate>("/persistence/chart-templates", {
      method: "POST",
      body: JSON.stringify(template),
    });
  },

  remove: (id: string) =>
    request<{ deleted: boolean }>(`/persistence/chart-templates/${encodeURIComponent(id)}`, {
      method: "DELETE",
    }),
};
