import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getGlobalConfig, listProfiles, getProfileDir, getStoreKeyPath } from "../runtime/globalPaths.js";
import { safetyNumber } from "@echolet/session-node";
import { openProfile, type ContactIdentifiers, type Profile } from "../runtime/profile.js";
import { closeReadline, confirm } from "./prompts.js";

async function ownIdentifiers(profile: Profile): Promise<ContactIdentifiers> {
  const { device_record, signal_identity_key } = (await profile.exportContact()).signal_bundle;
  const { identity_id, device_id, device_pubkey } = device_record;
  return { identity_id, device_id, device_pubkey, signal_identity_key };
}

function printSafetyNumber(own: ContactIdentifiers, contact: ContactIdentifiers): void {
  const groups = safetyNumber(own, contact).match(/\d{5}/g) ?? [];
  console.log(`\n🔐 КОД БЕЗОПАСНОСТИ для ${contact.identity_id}:`);
  for (let row = 0; row < groups.length; row += 4) console.log(`     ${groups.slice(row, row + 4).join(" ")}`);
  console.log(`\nСверьте его с собеседником голосом или при встрече: у обоих должны быть одинаковые 60 цифр.`);
}

export async function handleContactCommand(args: string[]): Promise<void> {
  const sub = args[0] || "list";
  const config = getGlobalConfig();
  const profileName = config.activeProfile || listProfiles()[0];

  if (!profileName) {
    console.error("Ошибка: нет созданных станций. Сначала выполните: echolet station");
    process.exit(1);
  }

  const profileDir = getProfileDir(profileName);
  const storeKeyPath = getStoreKeyPath(profileName);

  if (!existsSync(storeKeyPath) || !existsSync(join(profileDir, "client.sqlite"))) {
    console.error(`Ошибка: профиль "${profileName}" повреждён или не содержит ключей.`);
    process.exit(1);
  }

  // Set environment variable for store key if not present
  const storeKey = readFileSync(storeKeyPath, "utf8").trim();
  process.env.ECHOLET_STORE_KEY = storeKey;

  if (sub === "list") {
    console.log(`\n📖 АДРЕСНАЯ КНИГА СТАНЦИИ "${profileName}":\n`);
    try {
      const profile = await openProfile({ profileDir, environment: process.env });
      try {
        const contacts = await profile.listContacts();
        if (contacts.length === 0) {
          console.log(`  (список контактов пуст. Добавьте контакт: echolet contact add <файл_карточки.json>)\n`);
          return;
        }
        for (const contact of contacts) console.log(`  👤 ID: ${contact.identity_id}`);
        console.log(`\nВсего контактов: ${contacts.length}. Сверить код безопасности: echolet contact verify <ID>\n`);
      } finally {
        await profile.close();
      }
    } catch (err: unknown) {
      console.error("Не удалось прочитать контакты:", err instanceof Error ? err.message : String(err));
    }
    return;
  }

  if (sub === "add") {
    const cardArg = args[1];
    if (!cardArg) {
      console.error("Ошибка: укажите путь к файлу карточки контакта или JSON. Пример: echolet contact add alice.card.json");
      process.exit(1);
    }

    let cardData: unknown;
    try {
      if (existsSync(cardArg)) {
        cardData = JSON.parse(readFileSync(cardArg, "utf8"));
      } else {
        cardData = JSON.parse(cardArg);
      }
    } catch {
      console.error("Ошибка: некорректный JSON карточки контакта.");
      process.exit(1);
    }

    try {
      const profile = await openProfile({ profileDir, environment: process.env });
      try {
        const own = await ownIdentifiers(profile);
        const imported = await profile.importContact(cardData, {
          confirm: async (contact) => {
            printSafetyNumber(own, contact);
            return confirm("\nДобавить этот контакт?", false);
          },
        });
        if (imported) {
          await profile.requestMailboxRewalk();
          console.log(`\n✅ Контакт добавлен в станцию "${profileName}".`);
          console.log(`   Если код ещё не сверен, сделайте это до важной переписки: echolet contact verify <ID>\n`);
        } else {
          console.log("\n❌ Добавление контакта отклонено.");
        }
      } finally {
        closeReadline();
        await profile.close();
      }
    } catch (err: unknown) {
      console.error("Ошибка импорта контакта:", err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
    return;
  }

  if (sub === "verify") {
    const query = args[1];
    const profile = await openProfile({ profileDir, environment: process.env });
    try {
      const matches = (await profile.listContacts()).filter((contact) => !query || contact.identity_id.startsWith(query));
      const contact = matches[0];
      if (!contact || matches.length > 1) {
        console.error(contact
          ? "Ошибка: подходит несколько контактов. Укажите полный ID из: echolet contact list"
          : "Ошибка: такого контакта нет. Список: echolet contact list");
        process.exitCode = 1;
        return;
      }
      printSafetyNumber(await ownIdentifiers(profile), contact);
      console.log("Если цифры отличаются, не доверяйте этому контакту.\n");
    } finally {
      await profile.close();
    }
    return;
  }

  console.log(`Неизвестная подкоманда: echolet contact ${sub}`);
  console.log(`Доступно: list, add <card.json>, verify <id>`);
}
