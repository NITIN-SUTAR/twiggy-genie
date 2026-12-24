import type { Diet } from "@/lib/guardrails";

export interface DemoUser {
  token: string;
  label: string;
  name: string;
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
  address: string;
}

/** Used by the seed, the demo login route and the profile dialog. */
export const DEMO_USERS: DemoUser[] = [
  {
    token: "demo-veg-token",
    label: "Pure Veg",
    name: "Demo Veg",
    diet: "veg",
    allergens: [],
    city: "Bengaluru",
    budget: 500,
    address: "123 MG Road, Bengaluru",
  },
  {
    token: "demo-jain-token",
    label: "Strict Jain",
    name: "Demo Jain",
    diet: "jain",
    allergens: [],
    city: "Mumbai",
    budget: 600,
    address: "123 MG Road, Mumbai",
  },
  {
    token: "demo-allergy-token",
    label: "Peanut Allergy",
    name: "Demo Allergy",
    diet: "veg",
    allergens: ["peanuts", "dairy"],
    city: "Delhi",
    budget: 800,
    address: "123 MG Road, Delhi",
  },
  {
    token: "demo-nonveg-token",
    label: "Non-Veg",
    name: "Demo Non-Veg",
    diet: "nonveg",
    allergens: [],
    city: "Hyderabad",
    budget: 1000,
    address: "123 MG Road, Hyderabad",
  },
];
