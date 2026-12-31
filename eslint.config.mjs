import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";
import { dirname } from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// 分层策略：
//   error —— 真会咬人的问题（未使用变量、显式 any、未定义/不可达、跳转写错）
//   warn  —— React Compiler 的「建议性」规则。它们反映的是历史写法（在 effect 里
//            setState 做 hydration 等），要逐组件重写并配 UI 回归才能一次性清零，
//            先以 warn 暴露、由后续重构逐步消除，不靠 eslint-disable 掩盖。
const eslintConfig = [
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    linterOptions: {
      // 失效的 eslint-disable 必须报错（掩盖问题的高发区）
      reportUnusedDisableDirectives: "error",
    },
    rules: {
      // ---- 类型与变量：真错误 ----
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      // any 之外的类型断言仍允许：项目大量使用 DOM/第三方库的窄化
      "@typescript-eslint/ban-ts-comment": "off",
      "@typescript-eslint/no-non-null-assertion": "off",
      "@typescript-eslint/prefer-as-const": "off",

      // ---- React Compiler 建议规则：降级为 warn（见文件头说明）----
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/use-memo": "warn",
      // 依赖数组：项目里存在有意为之的“只在 open 变化时跑一次”，保持 warn 提醒
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/purity": "warn",
      "react-compiler/react-compiler": "off",

      // ---- React 常规 ----
      "react/no-unescaped-entities": "off",
      "react/display-name": "off",
      "react/prop-types": "off",

      // ---- Next.js ----
      "@next/next/no-img-element": "off",
      "@next/next/no-html-link-for-pages": "off",
      // 站内跳转应走 App Router；这条保留为 error 防回归
      "@next/next/no-location-assign-relative-destination": "error",

      // ---- 通用 ----
      "prefer-const": "off",
      // info 用于启动期运维日志（首启建库等），log/debug 仍按警告提示
      "no-console": ["warn", { allow: ["error", "warn", "info"] }],
      "no-debugger": "error",
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-redeclare": "error",
      "no-unreachable": "error",
      "no-fallthrough": "off",
      "no-case-declarations": "off",
      "no-irregular-whitespace": "off",
      "no-mixed-spaces-and-tabs": "off",
      "no-useless-escape": "off",
      "no-undef": "off", // TS 已经覆盖；关掉避免与 TS 解析冲突
      "no-unused-vars": "off", // 由 @typescript-eslint 版本接管
    },
  },
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      "examples/**",
      "skills",
      "tests/integration/**",
    ],
  },
];

export default eslintConfig;
