import { ChevronDown, CloudUpload, Save, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import {
  updateChartPreferences,
  useChartPreferences,
} from "../../../hooks/useChartPreferences.ts";
import type { IndicatorType } from "../../../lib/indicators.ts";
import { cn } from "@/lib/utils";
import type {
  ChartTemplate,
  ChartTemplateContent,
} from "../../../services/api/chart-templates.ts";
import { toast } from "../../../services/toast.ts";
import type { ChartTemplatesMenuProps } from "./types";
import { contentToPrefsPatch, snapshotContent } from "./templateSerializer";
import { useChartTemplates, useTemplateAutosave } from "./useChartTemplates";
import {
  AddTemplateRow,
  AutosaveRow,
  MenuRow,
  TemplateList,
} from "./TemplateList";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function ChartTemplatesMenu(props: ChartTemplatesMenuProps) {
  const { activeIndicators, onSetIndicators, activePlugins, onSetPlugins } = props;
  const prefs = useChartPreferences();
  const { templates, save, remove } = useChartTemplates();
  const [open, setOpen] = useState(false);
  const [manageMode, setManageMode] = useState(false);

  const activeName = prefs.activeChartTemplate;
  const autosave = prefs.chartTemplateAutosave;
  const content = snapshotContent(prefs, activeIndicators, activePlugins);

  // react-query guarantees `mutate` identity is stable across renders.
  const { mutate: saveMutate } = save;
  const saveFn = useCallback(
    (vars: { name: string; content: ChartTemplateContent }) => saveMutate(vars),
    [saveMutate],
  );
  useTemplateAutosave(autosave, activeName, content, saveFn);

  const applyTemplate = (t: ChartTemplate) => {
    const c = t.panels[0];
    if (!c) return;
    updateChartPreferences({ ...contentToPrefsPatch(c), activeChartTemplate: t.name });
    onSetIndicators((c.indicators ?? []) as IndicatorType[]);
    onSetPlugins(c.plugins ?? []);
    setOpen(false);
    toast.info("Templates", `Loaded "${t.name}"`);
  };

  const addTemplate = (name: string) => {
    save.mutate({ name, content });
    updateChartPreferences({ activeChartTemplate: name });
    toast.success("Templates", `Saved "${name}"`);
  };

  const deleteTemplate = (t: ChartTemplate) => {
    remove.mutate(t.id);
    if (t.name === activeName) updateChartPreferences({ activeChartTemplate: "" });
  };

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <div className="relative hidden md:block">
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            title="Chart layout templates"
            onClick={(e) => {
              if (e.detail === 0) setOpen((v) => !v);
            }}
            className={cn(
              "h-7 gap-1 rounded px-2 py-1 text-xs font-normal transition-colors hover:bg-secondary [&_svg]:size-3.5",
              open ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <CloudUpload className="h-3.5 w-3.5" />
            <span className="hidden max-w-[110px] truncate lg:inline">{activeName || "Templates"}</span>
            <ChevronDown className={cn("h-3 w-3 transition-transform", open && "rotate-180")} />
          </Button>
        </DropdownMenuTrigger>
      </div>

      <DropdownMenuContent align="end" className="w-60 p-1">
        <DropdownMenuLabel className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Layout templates
        </DropdownMenuLabel>
        <AutosaveRow
          enabled={autosave}
          onToggle={() => updateChartPreferences({ chartTemplateAutosave: !autosave })}
        />
        <AddTemplateRow onAdd={addTemplate} />
        <MenuRow
          icon={<Save className="h-3.5 w-3.5" />}
          label={activeName ? `Save "${activeName}"` : "Save template"}
          disabled={!activeName || autosave}
          onClick={() => {
            save.mutate({ name: activeName, content });
            toast.success("Templates", `Saved "${activeName}"`);
          }}
        />
        <MenuRow
          icon={<Trash2 className="h-3.5 w-3.5" />}
          label={manageMode ? "Done managing" : "Manage templates…"}
          onClick={() => setManageMode((v) => !v)}
        />
        <DropdownMenuSeparator className="my-1" />
        <DropdownMenuLabel className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          Recently used
        </DropdownMenuLabel>
        <div className="max-h-48 overflow-y-auto">
          <TemplateList
            templates={templates}
            activeName={activeName}
            manageMode={manageMode}
            onApply={applyTemplate}
            onDelete={deleteTemplate}
          />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
