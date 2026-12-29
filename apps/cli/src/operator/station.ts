import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { exec, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import {
  ensureEcholetDirs,
  getGlobalConfig,
  saveGlobalConfig,
  getProfileDir,
  getStoreKeyPath,
  getCardPath,
  getStationToken,
  isValidStationName,
  listProfiles,
  ensureKeyPermissions,
} from "../runtime/globalPaths.js";
import { startDaemon, stopDaemon, getDaemonStatus } from "../runtime/daemon.js";
import { ask, confirm, closeReadline } from "./prompts.js";
import { openProfile } from "../runtime/profile.js";
import { openOutboundMessenger } from "../runtime/outbound.js";
import { RelayClient } from "../transport/relayClient.js";
import { parseClientConfig, type ClientConfig } from "../runtime/config.js";

const HERE = typeof __dirname !== "undefined" ? __dirname : dirname(fileURLToPath(import.meta.url));

export function readStationProfileConfig(profileDir: string): ClientConfig {
  return parseClientConfig(JSON.parse(readFileSync(join(profileDir, "config.json"), "utf8")));
}

function resolveWebServerPath(): string {
  const candidates = [
    resolve(HERE, "../web-dist/server.js"),
    resolve(HERE, "./web-dist/server.js"),
    resolve(HERE, "../../web/dist/server.js"),
    resolve(HERE, "../../../apps/web/dist/server.js"),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return candidates[2] ?? candidates[0] ?? "";
}

function openBrowser(url: string): void {
  const cmd =
    process.platform === "darwin"
      ? `open "${url}"`
      : process.platform === "win32"
      ? `start "" "${url}"`
      : `xdg-open "${url}"`;
  exec(cmd, () => {});
}

/**
 * Waits for the station to answer, then opens the browser on a single-use link. The browser's argv
 * is visible to other accounts, so the station token itself is never put into it.
 */
async function openStation(port: number, token: string): Promise<boolean> {
  const origin = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`${origin}/api/session/ticket`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Echolet-Token": token },
        body: "{}",
      });
      const body = await response.json() as { ticket?: unknown };
      if (!response.ok || typeof body.ticket !== "string") return false;
      openBrowser(`${origin}/#ticket=${body.ticket}`);
      return true;
    } catch {
      await new Promise((resume) => setTimeout(resume, 250));
    }
  }
  return false;
}

async function openStationOrExplain(port: number, token: string): Promise<void> {
  if (await openStation(port, token)) return;
  console.error(`Не удалось открыть станцию на порту ${port}. Проверьте: echolet station status`);
  process.exitCode = 1;
}

async function askStationName(): Promise<string | null> {
  const callsign = await ask("Введите позывной станции (Callsign)", "Echo-Operator");
  if (isValidStationName(callsign)) return callsign;
  console.error("❌ Недопустимый позывной: 1–32 символа, буквы, цифры, пробел, \"-\" и \"_\", начиная с буквы или цифры.");
  return null;
}

export async function handleStationCommand(args: string[]): Promise<void> {
  const sub = args[0] || "setup";
  ensureEcholetDirs();

  if (sub === "setup" || (!sub.startsWith("-") && sub === "station")) {
    console.log(`\n=== 📻 МАСТЕР НАСТРОЙКИ СТАНЦИИ ECHOLET ===\n`);
    const callsign = await askStationName();
    if (callsign === null) {
      closeReadline();
      process.exitCode = 1;
      return;
    }
    const dir = getProfileDir(callsign);

    if (existsSync(dir)) {
      const overwrite = await confirm(`Станция "${callsign}" уже существует. Перезаписать ключи? (ВНИМАНИЕ: данные будут удалены)`, false);
      if (!overwrite) {
        console.log("Настройка отменена.");
        closeReadline();
        return;
      }
    }

    let relayUrl = (await ask("URL ретранслятора/релея (например, https://relay.example:8443)", getGlobalConfig().defaultRelayUrl)).trim();
    try {
      relayUrl = new URL(relayUrl).origin;
    } catch {}
    const profileConfig = {
      profile_version: 1,
      profile_id: randomUUID(),
      relay_url: relayUrl,
      database_path: "client.sqlite",
      store_key_env: "ECHOLET_STORE_KEY",
      request_timeout_ms: 10000,
      poll_batch_size: 20,
    };
    // Nothing is deleted until every answer is known to be usable.
    try {
      parseClientConfig(profileConfig);
    } catch {
      console.error("❌ Недопустимый URL релея: нужен адрес https:// (или http:// для этого компьютера).");
      closeReadline();
      process.exitCode = 1;
      return;
    }
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });

    const key = randomBytes(32);
    const storeKeyBase64 = key.toString("base64url");
    const keyPath = getStoreKeyPath(callsign);
    writeFileSync(keyPath, storeKeyBase64, { mode: 0o600 });
    ensureKeyPermissions(keyPath);

    console.log(`\n⏳ Генерация криптографических связок Double Ratchet & PreKeys...`);
    process.env.ECHOLET_STORE_KEY = storeKeyBase64;
    const profile = await openProfile({
      profileDir: dir,
      config: profileConfig,
      environment: process.env,
      initialize: true,
    });

    try {
      const card = await profile.exportContact();
      const cardPath = getCardPath(callsign);
      writeFileSync(cardPath, JSON.stringify(card, null, 2), { mode: 0o600 });
      console.log(`✅ Карточка абонента экспортирована: ${cardPath}`);
    } finally {
      await profile.close();
    }

    console.log(`⏳ Публикация пред-ключей (PreKeys) на релее...`);
    try {
      const messenger = await openOutboundMessenger({
        profileDir: dir,
        environment: process.env,
        relay: new RelayClient({ baseUrl: relayUrl, timeoutMs: 10000 }),
      });
      await messenger.publish();
      await messenger.close();
      console.log(`✅ Связки успешно опубликованы на ретрансляторе!`);
    } catch (err: unknown) {
      console.warn(`⚠️ Не удалось опубликовать ключи на релее прямо сейчас: ${err instanceof Error ? err.message : String(err)}`);
      console.warn(`(Веб-станция повторит публикацию автоматически после запуска)`);
    }

    const globalCfg = getGlobalConfig();
    globalCfg.activeProfile = callsign;
    globalCfg.defaultRelayUrl = relayUrl;
    saveGlobalConfig(globalCfg);

    console.log(`\n🎉 Станция "${callsign}" успешно создана и выбрана активной!`);
    console.log(`Запустите веб-клиент командой: echolet station start\n`);
    closeReadline();
    return;
  }

  if (sub === "start") {
    const config = getGlobalConfig();
    let targetProfile = config.activeProfile || listProfiles()[0];
    const profileIdx = args.indexOf("--profile");
    if (profileIdx !== -1 && args[profileIdx + 1]) {
      targetProfile = args[profileIdx + 1];
    }

    if (!targetProfile) {
      console.error("Ошибка: нет созданных станций. Сначала выполните: echolet station");
      process.exit(1);
    }

    let port = 3001;
    const portIdx = args.indexOf("--port");
    const portArg = portIdx !== -1 ? args[portIdx + 1] : undefined;
    if (portArg) {
      port = parseInt(portArg, 10) || 3001;
    }

    const isDaemon = args.includes("--daemon") || args.includes("-d");
    const shouldOpen = args.includes("--open") || args.includes("-o");

    const profileDir = getProfileDir(targetProfile);
    const keyPath = getStoreKeyPath(targetProfile);
    if (!existsSync(keyPath)) {
      console.error(`Ошибка: ключ хранилища ${keyPath} не найден.`);
      process.exit(1);
    }
    const storeKey = readFileSync(keyPath, "utf8").trim();
    const profileConfig = readStationProfileConfig(profileDir);

    const serverScript = resolveWebServerPath();
    if (!existsSync(serverScript)) {
      console.error(`Ошибка: веб-сервер не найден по пути ${serverScript}.`);
      console.error("Запустите сборку: pnpm --filter @echolet/web build");
      process.exit(1);
    }

    const serverArgs = [
      serverScript,
      "--port",
      port.toString(),
      "--profile",
      profileDir,
      "--label",
      targetProfile,
      "--relay-url",
      profileConfig.relay_url,
      "--store-key-env",
      profileConfig.store_key_env,
    ];

    const token = getStationToken();
    const link = `http://127.0.0.1:${port}/#token=${token}`;
    const env = {
      ...process.env,
      [profileConfig.store_key_env]: storeKey,
      ECHOLET_CLI_PATH: process.argv[1] || resolve(HERE, "../dist/cli.js"),
      ECHOLET_STATION_TOKEN: token,
    };

    if (isDaemon) {
      const status = getDaemonStatus("station");
      if (status.running) {
        console.log(`⚠️ Станция уже запущена (PID: ${status.pid}). Открыть: echolet station open`);
        if (shouldOpen) await openStationOrExplain(port, token);
        return;
      }
      const daemon = startDaemon("station", process.execPath, serverArgs, env);
      console.log(`\n🚀 Станция "${targetProfile}" запущена в фоновом режиме (PID: ${daemon.pid})`);
      console.log(`   Ссылка для входа (не передавайте её другим): ${link}`);
      console.log(`   Файл журнала:     ${daemon.logPath}\n`);
      if (shouldOpen) await openStationOrExplain(port, token);
      return;
    }

    console.log(`\n🚀 Запуск станции "${targetProfile}"... (Ctrl+C для остановки)`);
    console.log(`   Ссылка для входа (не передавайте её другим): ${link}\n`);
    const child = spawn(process.execPath, serverArgs, { env, stdio: "inherit" });
    child.on("exit", (code: number | null) => {
      process.exit(code ?? 0);
    });
    if (shouldOpen) await openStationOrExplain(port, token);
    return;
  }

  if (sub === "stop") {
    const res = stopDaemon("station");
    if (res.success) {
      console.log(`🛑 Станция успешно остановлена (бывший PID: ${res.pid}).`);
    } else {
      console.log(`ℹ️ Станция не запущена (${res.error}).`);
    }
    return;
  }

  if (sub === "status") {
    const status = getDaemonStatus("station");
    const config = getGlobalConfig();
    console.log(`\n📊 СТАТУС ВЕБ-СТАНЦИИ ECHOLET:`);
    console.log(`  Активный профиль: ${config.activeProfile || "не выбран"}`);
    if (status.running) {
      console.log(`  Состояние:        🟢 Работает (PID: ${status.pid})`);
      console.log(`  Лог-файл:         ${status.logPath}`);
    } else {
      console.log(`  Состояние:        ⚪ Остановлена`);
    }
    console.log("");
    return;
  }

  if (sub === "open") {
    let port = 3001;
    const portIdx = args.indexOf("--port");
    const portArg = portIdx !== -1 ? args[portIdx + 1] : undefined;
    if (portArg) {
      port = parseInt(portArg, 10) || 3001;
    }
    await openStationOrExplain(port, getStationToken());
    return;
  }

  console.log(`Неизвестная команда: echolet station ${sub}`);
  console.log(`Доступно: setup, start [--daemon] [--open], stop, status, open`);
}
