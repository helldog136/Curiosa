-- (T-095, part 3) Assistant rights by area. Purely additive: one nullable column, no row rewritten, no default value.
-- Every existing access keeps categoryLevels = NULL, which is the OLD model: its rights are computed exactly as before. An older core ignores the column.
ALTER TABLE "ApiToken" ADD COLUMN "categoryLevels" TEXT;
