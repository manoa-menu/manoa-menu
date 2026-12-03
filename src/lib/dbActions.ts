import { DayMenu, Location, FilteredSodexoMeal } from '@/types/menuTypes';
import { prisma } from '@/lib/prisma';
import { isDayMenu } from './ccMenuResponse';
import { chooseStoredSdxRows } from './sdxMenuFreshness';
import { parseSdxMeals } from './sdxMenuSource';

export async function insertCCMenu(
  menuInfo: DayMenu[],
  location: Location,
  language: string,
  date: string,
) {
  try {
    if (!menuInfo || menuInfo.length === 0) {
      console.log(`Skipping empty CC menu insert for ${date} (${language})`);
      return;
    }

    const weekMenu = JSON.parse(JSON.stringify(menuInfo));
    const existing = await getCCMenu(date, language);
    if (existing) {
      const existingMenu = (existing.menu as unknown as DayMenu[]) || [];
      if (Array.isArray(existingMenu) && existingMenu.length > 0 && existingMenu.every(isDayMenu)) {
        console.log(`CC menu already exists for ${date} (${language}); skipping insert`);
        return;
      }
      await prisma.campusCenterMenus.update({
        where: { id: existing.id },
        data: { menu: weekMenu },
      });
      return;
    }

    await prisma.campusCenterMenus.create({
      data: {
        week_of: date,
        location,
        menu: weekMenu,
        language,
      },
    });
  } catch (error) {
    console.error('Error inserting menu:', error);
    throw error;
  }
}

export async function getCCMenu(week_of: string, language: string) {
  try {
    return await prisma.campusCenterMenus.findFirst({
      where: {
        week_of,
        language,
      },
    });
  } catch (error) {
    console.error('Error fetching menu:', error);
    throw error;
  }
}

export async function insertSdxMenu(
  menuInfo: FilteredSodexoMeal[],
  location: Location,
  language: string,
  date: string,
) {
  try {
    // Don't persist blank menus — no unique (date, language) constraint, so they
    // duplicate on every cache miss / concurrent request.
    if (!menuInfo || menuInfo.length === 0) {
      console.log(`Skipping empty SDX menu insert for ${date} (${language}, ${location})`);
      return;
    }

    const weekMenu = JSON.parse(JSON.stringify(menuInfo));
    const existing = await getSdxMenu(date, language, location);

    if (existing) {
      let existingMenu: FilteredSodexoMeal[] = [];
      try {
        existingMenu = parseSdxMeals(existing.menu);
      } catch {
        console.warn('[sdx-menu] Replacing a damaged cached menu');
      }
      if (existingMenu.length > 0) {
        console.log(`SDX menu already exists for ${date} (${language}, ${location}); skipping insert`);
        return;
      }

      if (location === Location.GATEWAY) {
        await prisma.gatewayMenus.update({
          where: { id: existing.id },
          data: { menu: weekMenu },
        });
      } else if (location === Location.HALE_ALOHA) {
        await prisma.haleAlohaMenus.update({
          where: { id: existing.id },
          data: { menu: weekMenu },
        });
      } else {
        throw new Error('Invalid location');
      }
      return;
    }

    if (location === Location.GATEWAY) {
      await prisma.gatewayMenus.create({
        data: {
          date,
          location,
          menu: weekMenu,
          language,
        },
      });
    } else if (location === Location.HALE_ALOHA) {
      await prisma.haleAlohaMenus.create({
        data: {
          date,
          location,
          menu: weekMenu,
          language,
        },
      });
    } else {
      throw new Error('Invalid location');
    }
  } catch (error) {
    console.error('Error inserting menu:', error);
    throw error;
  }
}

/** Replace a stored day. insertSdxMenu keeps the first non-empty copy. */
export async function replaceSdxMenu(
  menuInfo: FilteredSodexoMeal[],
  location: Location,
  language: string,
  date: string,
) {
  try {
    if (!menuInfo || menuInfo.length === 0) {
      console.log(`Skipping empty SDX menu insert for ${date} (${language}, ${location})`);
      return;
    }

    const menu = JSON.parse(JSON.stringify(menuInfo));
    const where = { date, language };

    if (location === Location.GATEWAY) {
      const updated = await prisma.gatewayMenus.updateMany({ where, data: { menu } });
      if (updated.count === 0) {
        await prisma.gatewayMenus.create({
          data: { date, location, menu, language },
        });
      }
      return;
    }
    if (location === Location.HALE_ALOHA) {
      const updated = await prisma.haleAlohaMenus.updateMany({ where, data: { menu } });
      if (updated.count === 0) {
        await prisma.haleAlohaMenus.create({
          data: { date, location, menu, language },
        });
      }
      return;
    }
    throw new Error('Invalid location');
  } catch (error) {
    console.error('Error inserting menu:', error);
    throw error;
  }
}

/** Remember the next time this English day may call Sodexo. No row is created. */
export async function markSdxEnglishMenuChecked(
  date: string,
  location: Location,
  liveCheckAfter: Date,
) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Invalid menu date');
  }

  const where = { date, language: 'English' };
  const data = { liveCheckAfter };
  try {
    if (location === Location.GATEWAY) {
      await prisma.gatewayMenus.updateMany({ where, data });
      return;
    }
    if (location === Location.HALE_ALOHA) {
      await prisma.haleAlohaMenus.updateMany({ where, data });
      return;
    }
    throw new Error('Invalid location');
  } catch (error) {
    console.error('Error recording menu check:', error);
    throw error;
  }
}

/** Drop translated copies of one day so they are rebuilt from the new English menu. */
export async function deleteTranslatedSdxMenus(date: string, location: Location) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    throw new Error('Invalid menu date');
  }
  const where = { date, language: { not: 'English' } };
  try {
    if (location === Location.GATEWAY) {
      await prisma.gatewayMenus.deleteMany({ where });
      return;
    }
    if (location === Location.HALE_ALOHA) {
      await prisma.haleAlohaMenus.deleteMany({ where });
      return;
    }
    throw new Error('Invalid location');
  } catch (error) {
    console.error('Error deleting translated menu:', error);
    throw error;
  }
}

async function listSdxMenus(date: string, language: string, location: Location) {
  const where = { date, language };
  if (location === Location.GATEWAY) {
    return prisma.gatewayMenus.findMany({ where });
  }
  if (location === Location.HALE_ALOHA) {
    return prisma.haleAlohaMenus.findMany({ where });
  }
  throw new Error('Invalid location');
}

async function deleteSdxMenusById(location: Location, ids: number[]) {
  if (ids.length === 0) {
    return;
  }
  const where = { id: { in: ids } };
  if (location === Location.GATEWAY) {
    await prisma.gatewayMenus.deleteMany({ where });
    return;
  }
  if (location === Location.HALE_ALOHA) {
    await prisma.haleAlohaMenus.deleteMany({ where });
  }
}

export async function getSdxMenu(date: string, language: string, location: Location) {
  try {
    const rows = await listSdxMenus(date, language, location);
    const { chosen, deleteIds } = chooseStoredSdxRows(rows);
    if (deleteIds.length > 0) {
      try {
        await deleteSdxMenusById(location, deleteIds);
      } catch (error) {
        console.error('Error deleting empty menu rows:', error);
      }
    }
    return chosen;
  } catch (error) {
    console.error('Error fetching menu:', error);
    throw error;
  }
}

export async function getUserLanguageByEmail(email: string): Promise<string> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { language: true },
  });
  return user?.language || 'English';
}
