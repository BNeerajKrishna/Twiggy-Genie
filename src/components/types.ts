/** Plain English: the shapes of data the website receives from our API. */

export interface PublicProfile {
  name: string;
  email: string | null;
  city: string;
  delivery_address: string;
  diet: "veg" | "jain" | "eggetarian" | "nonveg";
  allergens: string[];
  default_budget: number;
}

export interface CartItem {
  dish_id: string;
  name: string;
  quantity: number;
  unit_price: number;
  line_total: number;
  spice_level: number;
  veg_type: "veg" | "egg" | "nonveg";
}

export interface Cart {
  restaurant: { restaurant_id: string; name: string; is_open: boolean } | null;
  items: CartItem[];
  item_count: number;
  total: number;
  eta_minutes: number | null;
  warnings: string[];
}

export interface Order {
  order_id: string;
  status: "PLACED" | "ACCEPTED" | "PREPARING" | "OUT_FOR_DELIVERY" | "DELIVERED" | "CANCELLED";
  status_label: string;
  restaurant: { restaurant_id: string; name: string };
  items: { dish_id: string; name: string; quantity: number; line_total: number }[];
  total: number;
  placed_at: string;
  eta_minutes: number;
  minutes_remaining: number;
  can_cancel: boolean;
  timeline: { status: string; at: string; reached: boolean }[];
}

export const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
export const DIET_OPTIONS = [
  { value: "veg", label: "Vegetarian" },
  { value: "jain", label: "Jain" },
  { value: "eggetarian", label: "Eggetarian" },
  { value: "nonveg", label: "Non-vegetarian" },
];
export const ALLERGEN_OPTIONS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export function rupees(n: number): string {
  return "₹" + n.toLocaleString("en-IN");
}
