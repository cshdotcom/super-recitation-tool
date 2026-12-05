import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // 类型错误必须阻塞构建：之前 ignoreBuildErrors:true 导致历史类型错误长期潜伏
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  // @napi-rs/canvas 是原生模块（.node 二进制），Turbopack 无法作为 ESM chunk 打包；
  // 只在「扫描版 PDF 逐页栅格化」用到，外部化后由 standalone 的 node_modules 直接 require。
  serverExternalPackages: ["@napi-rs/canvas"],
  // 不再使用 serverExternalPackages —— 把 pdf-parse / mammoth 全部打包进
  // server bundle，使 standalone 输出真正自包含，不依赖 nft 追踪外部包。
  // 之前 externalize 导致 nft 漏复制 mammoth 依赖树 → 生产 /api/parse 500。
  // 服务端 bundle target=node 不会应用 browser 字段，mammoth 的 Node 版
  // lib/unzip.js（认 buffer）会被打包；parse 路由同时传 buffer+arrayBuffer 兜底。
  // pdf-parse v2 是单文件 CJS bundle（pdfjs 内联），打包无 worker 追踪问题。
};

export default nextConfig;
