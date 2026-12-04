import { createContext } from "react";

// Hydration uses the render time stamped in the document before reading the live clock.
export const PriceRenderTime = createContext(0);
