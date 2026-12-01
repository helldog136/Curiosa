/**
 * The setting keys of the opt-in USAGE statistics (what a site tells the Curiosa project once a week), in one small file with no import.
 * They all start with `usageStats.`: the key `stats.enabled` already belongs to the site's own VISIT statistics (audience measure, on by default),
 * and the two must never share a key (a visit-statistics switch must not turn the weekly send on, nor the other way round).
 */
export const STATS_ENABLED_KEY = "usageStats.enabled";
export const STATS_ID_KEY = "usageStats.id";
/** The person has answered once (yes or no): the "Getting started" step is done and is never asked again. */
export const STATS_DECIDED_KEY = "usageStats.decided";
export const STATS_NEXT_KEY = "usageStats.next";
export const STATS_TRIES_KEY = "usageStats.tries";
