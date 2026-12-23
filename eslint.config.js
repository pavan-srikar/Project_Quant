import js from "@eslint/js";
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    plugins: {
      "react-hooks": reactHooks,
      "react-refresh": reactRefresh,
    },
    rules: {
      "no-empty": "off",
      "prefer-const": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/ban-ts-comment": "off",
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/components/ui/**", "src/__tests__/**"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "JSXAttribute[name.name='className'] Literal[value=/(\\[#|text-\\[\\d+px\\]|rounded-(?:xl|2xl|3xl)|shadow-(?:2xl|xl)|animate-in|fade-in-0|zoom-in-95|slide-in-from-|(?:bg|text|border|divide|ring|fill|stroke)-(?:neutral|gray|slate|zinc|stone|rose|red|green|emerald|amber|yellow|blue|purple|violet|indigo|pink|cyan|teal|lime|orange|sky|fuchsia)-\\d{2,3})/]",
          message:
            "Forbidden vibecoded class (hex utility / arbitrary text size / rounded-xl+ / shadow-xl+ / default palette colour / animate-in). Use design tokens — see docs/DESIGN_SYSTEM.md §3.",
        },
        {
          selector:
            "JSXAttribute[name.name='className'] TemplateElement[value.raw=/(\\[#|text-\\[\\d+px\\]|rounded-(?:xl|2xl|3xl)|shadow-(?:2xl|xl)|animate-in|fade-in-0|zoom-in-95|slide-in-from-|(?:bg|text|border|divide|ring|fill|stroke)-(?:neutral|gray|slate|zinc|stone|rose|red|green|emerald|amber|yellow|blue|purple|violet|indigo|pink|cyan|teal|lime|orange|sky|fuchsia)-\\d{2,3})/]",
          message:
            "Forbidden vibecoded class (hex utility / arbitrary text size / rounded-xl+ / shadow-xl+ / default palette colour / animate-in). Use design tokens — see docs/DESIGN_SYSTEM.md §3.",
        },
      ],
    },
  },
  {
    ignores: ["dist/**", "node_modules/**", "**/*.d.ts"],
  },
);
