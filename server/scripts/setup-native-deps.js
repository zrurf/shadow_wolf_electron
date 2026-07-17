#!/usr/bin/env node

/**
 * Windows 原生依赖安装脚本
 *
 * 解决 node-av@6.x 的 Windows MSVC 原生绑定未发布到 npm 的问题。
 * 从 GitHub Releases 下载正确的 MSVC 二进制文件。
 *
 * 运行时机：npm install 后自动执行（通过 postinstall 脚本链）
 */

import { createWriteStream, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Open } from 'unzipper';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const NODE_AV_VERSION = '6.1.1';
const MSVC_PACKAGE_DIR = join(ROOT, 'node_modules', '@seydx', 'node-av-win32-x64-msvc');
const MSVC_NODE_FILE = join(MSVC_PACKAGE_DIR, 'node-av.node');
const GITHUB_RELEASE_URL = `https://github.com/seydx/node-av/releases/download/v${NODE_AV_VERSION}/node-av-win32-x64-msvc-v${NODE_AV_VERSION}.zip`;

/**
 * 从 GitHub Releases 下载 MSVC 原生绑定
 */
async function setupMsvcBinding() {
  // 检查是否已存在正确版本的 MSVC 二进制
  if (existsSync(MSVC_NODE_FILE)) {
    const stat = await import('node:fs').then(fs => fs.statSync(MSVC_NODE_FILE));
    if (stat.size > 1000000) {
      console.log('[setup-native-deps] MSVC 原生绑定已存在，跳过下载');
      return;
    }
  }

  // 确保 MSVC 包目录存在
  if (!existsSync(MSVC_PACKAGE_DIR)) {
    mkdirSync(MSVC_PACKAGE_DIR, { recursive: true });
  }

  console.log(`[setup-native-deps] 正在从 GitHub 下载 node-av MSVC 原生绑定 v${NODE_AV_VERSION}...`);

  try {
    const response = await fetch(GITHUB_RELEASE_URL);
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${response.statusText}`);
    }

    const zipBuffer = Buffer.from(await response.arrayBuffer());
    const zipPath = join(MSVC_PACKAGE_DIR, 'node-av-msvc.zip');

    // 写入临时 zip 文件
    const { writeFileSync } = await import('node:fs');
    writeFileSync(zipPath, zipBuffer);

    // 解压 .node 文件
    const directory = await Open.file(zipPath);
    const nodeFile = directory.files.find(f => f.path.endsWith('.node'));

    if (!nodeFile) {
      throw new Error('ZIP 中未找到 .node 文件');
    }

    await new Promise((resolve, reject) => {
      nodeFile.stream()
        .pipe(createWriteStream(MSVC_NODE_FILE))
        .on('finish', resolve)
        .on('error', reject);
    });

    // 清理临时文件
    unlinkSync(zipPath);

    console.log('[setup-native-deps] MSVC 原生绑定安装成功');
  } catch (error) {
    console.warn(`[setup-native-deps] 下载 MSVC 原生绑定失败: ${error.message}`);
    console.warn('[setup-native-deps] 如果网络访问 GitHub 受限，请手动下载：');
    console.warn(`  ${GITHUB_RELEASE_URL}`);
    console.warn(`  解压到 ${MSVC_NODE_FILE}`);
    // 不退出，允许继续安装
  }
}

/**
 * 检查 MinGW 绑定的 DLL 依赖（仅提示）
 */
function checkMingwDependency() {
  const mingwNodeFile = join(ROOT, 'node_modules', '@seydx', 'node-av-win32-x64-mingw', 'node-av.node');
  if (existsSync(mingwNodeFile)) {
    console.log('[setup-native-deps] 检测到 MinGW 原生绑定（作为备选）');
  }
}

// 主流程
(async () => {
  if (process.platform !== 'win32') {
    console.log('[setup-native-deps] 非 Windows 平台，跳过 MSVC 绑定安装');
    return;
  }

  await setupMsvcBinding();
  checkMingwDependency();
})();
