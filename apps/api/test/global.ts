import { migrate } from "../scripts/migrate.ts";
export const setup = () => migrate(process.env.TEST_DATABASE_OWNER_URL!);
