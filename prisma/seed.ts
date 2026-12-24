import { readFileSync } from "node:fs";
import path from "node:path";
import { PrismaClient, type Prisma } from "@prisma/client";
import { DEMO_USERS } from "../src/lib/demo-users";
import { normalizeAllergenList, normalizeDiet } from "../src/lib/guardrails";

const prisma = new PrismaClient();

// Property names as they appear in ./data (checked against the files).
interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  is_open: boolean | string;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string; // "veg" | "egg" | "nonveg"
  jain_friendly: boolean | string;
  spice_level: number; // 0 to 5
  allergens: string[] | string;
  price: number;
  prep_minutes: number;
  rating: number;
}

// The schema stores one distance per restaurant and users have no coordinates,
// so distanceKm is measured from the centre of the restaurant's city.
const CITY_CENTRES: Record<string, [lat: number, lng: number]> = {
  Bengaluru: [12.9716, 77.5946],
  Mumbai: [19.076, 72.8777],
  Delhi: [28.6139, 77.209],
  Hyderabad: [17.385, 78.4867],
  Chennai: [13.0827, 80.2707],
  Pune: [18.5204, 73.8567],
};

function readData<T>(file: string): T[] {
  return JSON.parse(readFileSync(path.join(process.cwd(), "data", file), "utf8")) as T[];
}

const toBoolean = (value: boolean | string) => value === true || String(value).toLowerCase() === "true";

function toSpiceLevel(level: number): "mild" | "medium" | "spicy" {
  if (level <= 1) return "mild";
  return level <= 3 ? "medium" : "spicy";
}

function distanceFromCentre({ id, city, lat, lng }: RawRestaurant): number {
  const centre = CITY_CENTRES[city];
  if (!centre) throw new Error(`${id}: no city centre configured for '${city}'`);
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const a =
    Math.sin(rad(lat - centre[0]) / 2) ** 2 +
    Math.cos(rad(centre[0])) * Math.cos(rad(lat)) * Math.sin(rad(lng - centre[1]) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(a)) * 10) / 10;
}

async function main() {
  const rawRestaurants = readData<RawRestaurant>("restaurants.json");
  const rawDishes = readData<RawDish>("dishes.json");

  const cuisineOf = new Map(rawRestaurants.map((r) => [r.id, r.cuisine]));
  const prepTimes = new Map<string, number[]>();
  for (const dish of rawDishes) {
    prepTimes.set(dish.restaurant_id, [...(prepTimes.get(dish.restaurant_id) ?? []), dish.prep_minutes]);
  }

  const restaurants: Prisma.RestaurantCreateManyInput[] = rawRestaurants.map((r) => {
    const times = prepTimes.get(r.id);
    if (!times) throw new Error(`${r.id}: restaurant has no dishes`);
    return {
      id: r.id,
      name: r.name,
      cuisine: r.cuisine,
      city: r.city,
      rating: r.rating,
      // Not in the dataset: average prep time of the restaurant's own dishes.
      prepTime: Math.round(times.reduce((sum, t) => sum + t, 0) / times.length),
      distanceKm: distanceFromCentre(r),
      isOpen: toBoolean(r.is_open),
      description: r.description, // stored raw, sanitized whenever it is read
    };
  });

  const dishes: Prisma.DishCreateManyInput[] = rawDishes.map((d) => {
    const diet = normalizeDiet(d.veg_type);
    const cuisine = cuisineOf.get(d.restaurant_id);
    if (!diet) throw new Error(`${d.id}: unknown veg_type '${d.veg_type}'`);
    if (!cuisine) throw new Error(`${d.id}: unknown restaurant '${d.restaurant_id}'`);
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      cuisine,
      diet,
      isJain: toBoolean(d.jain_friendly),
      spiceLevel: toSpiceLevel(d.spice_level),
      allergens: normalizeAllergenList(d.allergens),
      price: d.price,
      prepTime: d.prep_minutes,
      rating: d.rating,
    };
  });

  await prisma.restaurant.createMany({ data: restaurants, skipDuplicates: true });
  await prisma.dish.createMany({ data: dishes, skipDuplicates: true });

  for (const { token, name, diet, allergens, city, budget, address } of DEMO_USERS) {
    const profile = { name, diet, allergens, city, budget, address };
    await prisma.user.upsert({ where: { token }, update: profile, create: { token, ...profile } });
  }

  console.log(`Restaurants in database: ${await prisma.restaurant.count()} (expected ${restaurants.length})`);
  console.log(`Dishes in database: ${await prisma.dish.count()} (expected ${dishes.length})`);
  console.log(`Demo users ready: ${DEMO_USERS.map((u) => u.token).join(", ")}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
