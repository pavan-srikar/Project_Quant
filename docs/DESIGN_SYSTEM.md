# Project Quant — Design System & UI Reuse Policy

This is the design prompt. Read it **before** writing any JSX, className, or UI component. If a component already exists, reuse it. Do not hand-roll a twin.

---

## 1. The One Rule

> Check `src/components/ui/` first. If a primitive covers 80% of the need, use it and pass `className` for the rest. Rebuilding a button, card, or tooltip from raw `<div>`/`<button>` is a bug.

Reuse is not taste here — it is the rule from `AGENTS.md` §6 ("Match the existing style. Reuse existing components, hooks, and utilities instead of writing twins.").

---

## 2. Existing Primitives (source of truth: `src/components/ui/`)

### `Button` — `@/components/ui/button`
- Variants: `default`, `destructive`, `outline`, `secondary`, `ghost`, `link`, `buy`, `sell`, `success`, `warning`.
- Sizes: `default` (h-8), `sm` (h-7), `lg` (h-9), `icon` (h-7 w-7).
- Extra props: `loading` (spins + disables), `asChild` (render as `<a>`/`<Link>`), plus all native button attributes.
- Also exports `buttonVariants` for styling non-button elements with the same look.
- Use for: every clickable action, including icon-only (`size="icon"`), buy/sell actions (`variant="buy"` / `"sell"`).

```tsx
import { Button } from "@/components/ui/button";
<Button variant="buy" size="sm" loading={isPending} onClick={submit}>Buy</Button>
```

### `Card` family — `@/components/ui/card`
- Exports: `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`.
- Already applies `rounded-lg border border-border bg-card text-card-foreground shadow-sm`.
- Use for: any boxed panel/content surface. Compose the parts; don't restyle a `<div>` to look like a card.

```tsx
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
<Card><CardHeader><CardTitle>Positions</CardTitle></CardHeader><CardContent>...</CardContent></Card>
```

### `Tooltip` — `@/components/ui/tooltip`
- Exports: `TooltipProvider` (mounted once in `src/main.tsx`), `Tooltip`, `TooltipTrigger`, `TooltipContent`.
- Use for: hover hints on icons/truncated values. `sideOffset` defaults to 4.

```tsx
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
```

### `Dialog` — `@/components/ui/dialog`
- Exports: `Dialog`, `DialogTrigger`, `DialogPortal`, `DialogOverlay`, `DialogContent`, `DialogHeader`, `DialogFooter`, `DialogTitle`, `DialogDescription`, `DialogClose`.
- `DialogContent` renders the portal + overlay + a top-right X close button automatically (pass `hideClose` if the dialog has its own close affordance). Base styling is compact: `bg-card border-border shadow-panel p-4 gap-3 max-h-[85vh] overflow-y-auto max-w-lg sm:rounded-lg`, centered via `left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50`.
- Always include a `DialogTitle` and a `DialogDescription` (can be `sr-only`) — Radix logs console errors without them. Radix handles Escape and outside-click close; drop hand-written backdrop/Escape handlers.
- Use for: every modal dialog. Never rebuild a `fixed inset-0` overlay by hand.

### `DropdownMenu` — `@/components/ui/dropdown-menu`
- Exports: `DropdownMenu`, `DropdownMenuTrigger`, `DropdownMenuContent`, `DropdownMenuItem`, `DropdownMenuCheckboxItem`, `DropdownMenuLabel`, `DropdownMenuSeparator`, `DropdownMenuGroup`, `DropdownMenuPortal`.
- Content renders in a portal with `z-50 bg-card border-border p-1 text-xs` styling. Pass the trigger's existing `data-testid` onto the trigger element (`Button asChild` or `DropdownMenuTrigger asChild`) so tests keep working.

### `Label` — `@/components/ui/label`
- `Label` is the compact form label (`text-2xs uppercase text-muted-foreground`) with Radix `htmlFor` association.

### `Select` — `@/components/ui/select`
- Exports: `Select`, `SelectGroup`, `SelectValue`, `SelectTrigger`, `SelectContent`, `SelectLabel`, `SelectItem`, `SelectSeparator`.
- `Select` takes controlled `value` + `onValueChange` (string, same value as the old `<option value>`); `SelectTrigger` is compact (`h-7 rounded-md text-xs bg-panel border-border`) and renders the ChevronDown automatically; `SelectContent` renders in a portal (`z-50 bg-card border-border text-card-foreground shadow-panel`).
- Radix forbids an empty-string `SelectItem` value — map a legacy `<option value="">` to a sentinel string such as `"__none__"` (or `"all"`) and translate it in `onValueChange`.

### `Table` — `@/components/ui/table`
- Exports: `Table`, `TableHeader`, `TableBody`, `TableFooter`, `TableRow`, `TableHead`, `TableCell`, `TableCaption`.
- Compact settings: `Table` = `w-full border-collapse text-xs tabular-nums`; `TableHead` = `px-2.5 py-1.5 text-2xs font-medium uppercase tracking-wider text-muted-foreground`; `TableCell` = `px-2.5 py-1.5`; `TableRow` = `border-b border-border/50 hover:bg-muted/40`. Add `font-mono` / value color per cell.
- For sticky headers pass `className="sticky top-0 z-10 bg-card"` on `TableHeader`.

### `Tabs` — `@/components/ui/tabs`
- Exports: `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`. Controlled `value` + `onValueChange`.
- **Role change:** `TabsTrigger` renders `role="tab"` (not `role="button"`). Any test or e2e that queried these controls as buttons must be updated in the same change.
- Compact defaults: `TabsList` = `h-8 gap-1 rounded-md bg-muted p-0.5`; `TabsTrigger` = `h-7 px-2.5 text-xs`, active via `data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-sm`. Override active colors with `data-[state=active]:` prefixed classes in `className`.

### `Badge` — `@/components/ui/badge`
- `Badge` + `badgeVariants`; variants `default`, `secondary`, `outline`, `destructive`, `success`, `buy`, `sell`, `warning`.
- Use `variant="buy"` / `"sell"` for LONG/SHORT and positive/negative PnL pills, `success` / `destructive` where the semantic is generic success/error. Never rebuild a hex pill.

### `Input` — `@/components/ui/input`
- `Input` = compact form input (`h-7 px-2 text-xs bg-input border-border`), forwards all native input props. Pass `className` for width overrides (`w-20`, `font-mono`, etc.). Do not use it for `type="checkbox"` / `type="color"` controls — leave those native.

### `Toaster` (sonner) — `@/components/ui/sonner`
- `Toaster` wrapper themed with tokens, mounted once in `src/main.tsx`. Toasts are fired through `src/services/toast.ts` (`toast.success(title, message)` etc.) — never import sonner directly in feature code.

### `Popover` — `@/components/ui/popover`
- Exports: `Popover`, `PopoverTrigger`, `PopoverContent`, `PopoverAnchor`. `PopoverContent` renders in a portal (`z-50 w-72 rounded-md border border-border bg-card p-3 text-xs text-card-foreground shadow-panel`) and accepts `align`, `side`, `sideOffset`, `className`.
- Use for anchored floating panels (e.g. the color picker flyout). Radix handles outside-click and Escape.

### `IconButton` — `@/components/ui/icon-button`
- Icon-only button: variants `ghost` (default), `outline`, `secondary`, `destructive`; sizes `sm` (h-6), `md` (h-7), `lg` (h-8). Boolean `active` prop applies the armed state (`bg-accent-soft text-accent`). Pass `aria-label`/`title` + a lucide icon child.

### `Toolbar` — `@/components/ui/toolbar`
- `Toolbar` (`min-h-11` flex row, `bg-panel`, border-b, `py-1.5`), `ToolbarGroup` (flex gap-1), `ToolbarSeparator` (1px vertical rule). Compose toolbar rows from these + `IconButton`/`Button` (sm/lg).

### `PanelHeader` — `@/components/ui/panel-header`
- `PanelHeader` renders the standard panel header row (h-8, `bg-panel-header`, title left / `actions` right). Pass `title` and `actions`; do not hand-build header rows.

### `EmptyState` — `@/components/ui/empty-state`
- `EmptyState` renders the standard centered muted empty/loading message with optional `icon` and `message`.

### Known gaps (no primitive yet)
All planned primitives are in place. If something is genuinely missing and used **in two or more places**, create it in `src/components/ui/` (see §5). For a single-use one-off, keep it local to the feature folder.

### Other reusable UI (outside `ui/`)
- Modal shell / dialogs: `src/components/trading-dialogs/`, `src/components/indicator-settings/`
- Color picker: `src/components/color-picker/`
- Toasts: `src/services/toast.ts`
- Numbers/steppers: `src/components/indicator-settings/NumberStepper.tsx`
- Icon set: `lucide-react` only (no mixed icon libraries, no hand-drawn SVG unless a custom trading glyph is required).

---

## 3. Design Tokens (never hardcode colors)

All colors come from CSS variables in `src/styles/theme.css`, exposed as Tailwind classes in `tailwind.config.js`.

| Need | Use class / token |
| :--- | :--- |
| Page background / ink | `bg-background`, `text-foreground` |
| Chrome / sidebar / toolbar surface | `bg-panel` |
| Panel header row | `bg-panel-header` |
| Card or panel surface | `bg-card`, `text-card-foreground` |
| Secondary surface | `bg-secondary`, `text-secondary-foreground` |
| Muted surface / border | `bg-muted`, `text-muted-foreground`, `border-border` |
| Subtle divider | `border-border-subtle` |
| Row / control hover | `bg-surface-hover` |
| Armed / soft-primary surface | `bg-accent-soft` + `text-accent` |
| Primary action / accent | `bg-primary`, `text-primary-foreground`, `text-accent` |
| Positive / bullish | `bg-buy`, `text-success` (`--buy`, `--success`) |
| Negative / bearish | `bg-sell`, `text-destructive` (`--sell`, `--destructive`) |
| Warning | `bg-warning`, `text-warning` |
| Focus ring | `ring-ring` |
| Radius | `rounded-lg` (10px) / `rounded-md` (8px) / `rounded-sm` (6px) from `--radius` |
| Shadow | `shadow-panel` (floating surfaces) / `shadow-glow` (armed glow) / `shadow-sm` (cards) |
| Type scale | `text-2xs` 10 / `text-xs` 12 / `text-sm` 13 / `text-base` 14 / `text-lg` 16 |
| Control heights | `h-7` 28 (toolbar/rows/sm) · `h-8` 32 (default) · `h-9` 36 (large) |
| Font | `font-sans` = Geist Variable; `font-mono` = JetBrains Mono Variable for prices/numbers |

Rules:
- **No raw hex or arbitrary color values** (`bg-[#1e222d]`, `text-neutral-400`, `text-[11px]`, `rounded-xl`, `shadow-2xl`) anywhere. Legacy hardcoded colors are slop — replace with tokens. If a token is genuinely missing, add it to `theme.css` (both `:root` and `.light`) and `tailwind.config.js`, then use the token.
- **Enforced automatically:** `npm run lint` (`no-restricted-syntax` on JSX `className`) and `node scripts/forbidden-classes.mjs` (called by `scripts/scope_check.mjs`) fail on raw hex utilities, default Tailwind palette colours (`neutral-*`, `rose-*`, `amber-*`, …), arbitrary `text-[Npx]`, `rounded-xl+`, `shadow-xl/2xl`, and `animate-in`/`fade-in-0`/`zoom-in-95`/`slide-in-*`.
- **Fonts:** bundled via `@fontsource-variable/geist` + `@fontsource-variable/jetbrains-mono`, imported once in `src/main.tsx`. Two families only — do not add more font packages.
- Numeric cells use `font-mono` + `tabular-nums` (Table primitive applies `tabular-nums` by default).
- Buy/sell/PnL semantics always use `buy`/`sell`/`success`/`destructive` tokens — never green/red Tailwind defaults.
- Size and spacing conventions: compact terminal density. Toolbar controls `h-7`–`h-8`, panels `text-xs`–`text-sm`, section padding `p-3`/`p-4`, gaps `gap-1`–`gap-2`.

---

## 4. Reuse Decision Flow

Before writing UI code, run this in order:

1. **Search `src/components/ui/`** and nearby feature folders for an existing component (`read_file` / `search_files`, not memory).
2. **Fits already?** → Import and use it. Pass `className` or a variant for small tweaks.
3. **Almost fits?** → Extend it with a new variant/prop (in that component), not a parallel component.
4. **Same markup already used in 2+ files?** → Extract a shared component into `src/components/ui/` (or the shared feature folder), then replace all call sites in the same change.
5. **Single-use, one place only?** → Keep it local inside the feature folder. Do not pre-abstract.
6. **Never**: copy-paste a card/button/tooltip look into a new file, wrap an existing primitive in a near-identical wrapper, or add a new UI library.

---

## 5. Adding a New Primitive

- Location: `src/components/ui/<name>.tsx` (single file, PascalCase exports, lowercase filename — matches `button.tsx`, `card.tsx`, `tooltip.tsx`).
- Pattern: `React.forwardRef`, props interface `<Name>Props`, merge classes with `cn()` from `@/lib/utils`, variants via `cva` (already a dependency), `displayName` set.
- Use semantic tokens from §3. Support light and dark automatically (no `.light`-specific hacks).
- Must stay **under 300 lines** (`AGENTS.md` §3).
- No new dependencies without an explicit ask.
- `components.json` at repo root is hand-written shadcn CLI metadata. Never run `npx shadcn init` (it rewrites `src/styles/global.css` and overwrites primitives) — add or edit primitives by hand.
- Radix primitives are allowed (installed: `@radix-ui/react-slot`, `@radix-ui/react-tooltip`, `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu`, `@radix-ui/react-select`, `@radix-ui/react-tabs`, `@radix-ui/react-popover`, `@radix-ui/react-label`); check `package.json` before importing anything else.
- Edit to `src/components/ui/` is a **shared-path blast radius**: declare it in your reply and run the full gate plus Layer B review (`docs/testing/TESTING.md`).

---

## 6. Forbidden Patterns

- Raw `<button>` with hand-written colours/radius instead of `<Button>`.
- `<div className="rounded-lg border border-border bg-card ...">` instead of `<Card>`.
- Custom hover tooltip CSS instead of `<Tooltip>`.
- Duplicating a dialog/modal shell per feature instead of reusing the existing dialog pattern.
- New icon library or inline SVG replacing a `lucide-react` icon.
- Hardcoded `#hex`, `rgb()`, or `text-green-500` / `text-red-500` instead of theme tokens.
- Copying a component "to tweak it" — extend the original or pass props/className.
- Pre-creating primitives for imagined future use (anti-slop: no speculative abstraction).

---

## 7. Pre-Flight Checklist (run before writing JSX)

- [ ] I checked `src/components/ui/` for an existing primitive.
- [ ] I checked the feature folder for a component that already does this.
- [ ] My colors use theme tokens, not hex.
- [ ] My text/background/border classes use `foreground`/`background`/`card`/`border`/`muted-foreground`.
- [ ] Buy/sell/positive/negative use `buy`/`sell`/`success`/`destructive`.
- [ ] Any new shared component lives in `src/components/ui/` and follows the `forwardRef` + `cn()` pattern.
- [ ] Any change to `src/components/ui/` is declared as a blast radius and gets the full gate.

---

## 8. Copy-Paste Prompt for AI Agents

```
Read docs/DESIGN_SYSTEM.md before touching UI.
Reuse components from src/components/ui/ (Button, Card, Tooltip) instead of writing new ones.
Use theme tokens (bg-card, text-muted-foreground, border-border, bg-buy, bg-sell) — no hex colors.
If a primitive is missing and used 2+ places, add it to src/components/ui/ (forwardRef + cva + cn, <300 lines).
If a shared component already covers 80%, extend it with a variant/prop — don't create a twin.
```

---

## 9. Sync

If you add, rename, or remove a primitive in `src/components/ui/`, update §2 of this doc and the directory listing in `docs/UI_AND_STYLING.md` in the same change.
