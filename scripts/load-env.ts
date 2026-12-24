/** Import this first: other modules read process.env while they load, and tsx does not read .env itself. */
import { existsSync } from "node:fs";

if (existsSync(".env")) process.loadEnvFile(".env");
