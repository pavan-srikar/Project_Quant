export const LE_BREAKER_PART_1 = `// @version=6
//   LE Breaker  v1.9.2
//   (c) CoryM76 - All Rights Reserved
//   Part of the LiquidityEdge suite.
//
//   v1.9.2 - CLEAN-UP. Removed: Unicorn (yellow highlight, HTF FVG pull), the whole
//     BUY / SELL trigger engine (retest triggers, trade ladders, stops, targets, 50%
//     lines, trade log) for breakers and mitigations, and their alerts. The chart now
//     shows only zones: breakers, mitigations and order blocks, with plain names.
//     Defaults: Reaper FVG bar ON and PURPLE, hover info dots OFF. Dashboard trimmed to live
//     counts, bias and nearest zones. One less request.security call.
//
//   v1.8.3 - fix compile error CE10235 in the hover info label code.
//
//   v1.8.2 - HOVER INFO. Every zone gets a small i; hover it for what the zone
//     is, how to use it, test count, unicorn and Reaper meaning. The purple bar
//     is the Reaper FVG and is now named on the chart. Toggle in Cleanup.
//
//   v1.8.1 - stacked zones no longer print their names on top of each other.
//     When zone texts would land at about the same price (within "Stack
//     distance" x ATR), the first stays at the far right, the next shifts to
//     the middle of the box, the next to the left. Toggle in Cleanup.
//
//   v1.8.0 - CLEAN CHART. All BUY / SELL triggers (breaker and mitigation) now
//     default OFF, so no trade ladders (entry / stop / TP lines) are drawn
//     unless you turn them on. Zone labels are gone: each zone now prints its
//     name as plain text inside the box at the far right (Bullish Breaker,
//     Bearish Breaker, Bullish Mitigation, Bearish Mitigation, Bullish Order
//     Block, Bearish Order Block) - no label box, no stars. Stars are an
//     option (Show test / grade stars, off by default) and the fade-on-test
//     is off by default. Text position Bottom / Middle / Top in Cleanup.
//
//   v1.7.5 - order block labels (name + test stars) now sit INSIDE the box in
//     its bottom-right corner and move with the box. Setting: "Label
//     position" in Order Blocks (Inside right / Left edge).
//
//   v1.7.4 - order block boxes now use a dashed border by default (setting:
//     "Box border style" in Order Blocks) so they read differently from the
//     solid breaker and mitigation boxes.
//
//   v1.7.3 fix - zone labels were unreadable: the label box was filled with the
//     zone's own border color and the text was the same color, so the stars
//     and name disappeared. Labels now sit on a dark backing (own setting,
//     "Zone label background") with the direction-colored text on top.
//
//   v1.7.2 - safety build: grade symbols are plain ASCII (* solid, - hollow)
//     so the file contains no special characters at all. The "Grade symbols"
//     setting was removed. Added after a 'script could not be translated'
//     error on v1.7.1.
//
//   v1.7.1 fix - compile error CE10123: color.t() returns a decimal (float) but
//     the zone's stored base transparency was declared as a whole number
//     (int). Field is now float.
//
//   v1.7.0 - CLEANUP + GRADED ORDER BLOCKS.
//     NEW  Order Blocks: the last opposite candle before a displacement move
//          that breaks swing structure. Tracked per direction, faded and
//          removed on a close through the zone. Visual + alerts (no trades).
//     NEW  Grading stars on every zone (order blocks, breakers, mitigations):
//          "Test count" (default) = a star turns solid each time price
//          returns to the zone; "Quality grade" = solid stars for each
//          confluence the zone formed with (FVG in the leg, liquidity sweep,
//          HTF aligned, discount/premium for order blocks; unicorn / HTF /
//          Reaper for breakers). Stars are drawn in plain ASCII: * = solid, - = hollow.
//     NEW  Cleanup group: breaker on/off toggle, compact labels (default),
//          zones auto-removed after N bars (default 400), zones fade a little
//          with every test, zone label size.
//     CHG  Lower clutter defaults: breakers kept 8 -> 5, mitigations 12 -> 6,
//          targets 5 -> 3, trades kept 6 -> 3, finished trades cleared after
//          90 bars (was never). All still adjustable. Saved settings stay
//          until the indicator is removed and re-added.
//
//   v1.6.3 fix - HTF Confluence "Structure" mode was checking the wrong
//   thing: bullish alignment was "not htfStructBear" (absence of opposing
//   structure) rather than "htfStructBull" (actual confirming structure) -
//   the loosER test, when the tooltip describes Structure as the stricter,
//   "purer but choppier" alternative to EMA mode. Now requires genuine
//   confirming structure on the correct side, matching what the tooltip
//   already promised.
//
//   v1.6.2 fix - Unicorn's default detection mode ("HTF FVG") never applied
//   the "Min FVG size" filter (i_fvgMin). The other two modes ("Chart-TF
//   displacement", "Any overlap") correctly check (hi - lo) >= i_fvgMin
//   before accepting a gap as valid - the HTF FVG branch skipped that check
//   entirely, so on the default setting a genuinely tiny, insignificant
//   1-tick HTF gap counted as a full unicorn confluence the same as a
//   meaningful one. Now applies the same size filter there too, so all
//   three unicorn modes respect the same minimum-size setting consistently.
//
//   v1.6.1 fix - "Show take profit lines" OFF hid the lines but the label
//   boxes could still reappear. Root cause: two OTHER places in the trade
//   lifecycle recolor TP lines/labels to the grey "done" color (i_doneCol,
//   which is only 45% transparent - clearly visible) whenever a TP level
//   gets hit, or whenever a trade fully completes - and neither of those
//   recolors checked i_showTP, so they'd override the fully-transparent
//   styling set at creation the moment either of those happened. Both spots
//   (the TP-hit detection loop, and f_greyLockTrade's TP loop) now skip
//   that recolor entirely when i_showTP is off, so a hidden TP stays hidden
//   through its whole lifecycle instead of just at creation.
//
//   v1.6 add - TP VISIBILITY + AGE-BASED CLEANUP. Two additions to cut down
//   completed-trade clutter (up to "Trades kept on chart" completed trades'
//   full TP ladders could sit on the chart simultaneously before):
//     - "Show take profit lines" toggle (Stop / Targets group) - OFF hides
//       all TP lines/labels while leaving entry/stop visible. Implemented by
//       always creating the TP line/label objects (so array lengths stay in
//       lockstep with the price-target array everywhere else in the file
//       indexes them) but rendering them fully transparent when off, rather
//       than skipping their creation - the latter would have desynced the
//       arrays and thrown index errors in the hit-detection and lifecycle
//       code.
//     - "Auto-clear a completed trade after N bars" (0 = never) - once a
//       trade is done (won or stopped), its entry/stop/TP drawings and its
//       array slot are removed entirely after this many bars, independent
//       of "Trades kept on chart" (which caps by COUNT, not age). New
//       doneBar field on Trade tracks completion time for this.
//
//   v1.5 add - REAPER INVERSION FVG. The ICT Reaper PD Array: a fair value
//   gap sitting within the breaker's own impulsive leg (the sweep-to-MSS
//   move), located in discount (bullish breaker) or premium (bearish
//   breaker) relative to that leg's range - the idea being to enter when
//   price returns to that gap, catching the reversal against traders who
//   got stopped out. Distinct from Unicorn (which checks for FVG overlap
//   generally, HTF or chart-TF) - Reaper specifically requires the gap to
//   be inside THIS breaker's own leg AND on the cheap/expensive side of it.
//   Runs on both Breaker and Mitigation (shares the same underlying
//   mechanics). New "Reaper Inversion FVG" input group: on/off, a minimum-
//   distance-beyond-equilibrium buffer (0 = just past 50%), a toggle to use
//   the Reaper zone as the entry pocket when present (on by default -
//   overrides the Unicorn pocket, since it's the more specific zone), and
//   its own fill/border colors. Tags "REAPER" onto the zone label and the
//   BUY/SELL signal string when a trade fires off a Reaper zone. Reaper's
//   own drawing box is tracked and cleaned up the same way the existing
//   zone/CE/label already are - no orphaned drawings left behind on
//   invalidation or array eviction.
//
//   Standalone ICT breaker-block engine. Detects failed order blocks that
//   flip polarity after a liquidity sweep and a market-structure shift
//   (body close required), marks the breaker zone, flags it as a "unicorn"
//   when it overlaps a fair value gap, and fires BUY / SELL triggers on the
//   retest with an SL + TP ladder.
//
//   v1.4 changes:
//     - Breaker zone anchor default flipped from "Candle range" to "Candle
//       body" - the ICT material is explicit that the breaker zone itself
//       (not just which candle gets picked) should use the candle body, not
//       the full wick-to-wick range. Both options remain available.
//     - ADDED: Mitigation Block engine (Ch 4.3.2). Same underlying sweep ->
//       structure-shift -> anchor-candle -> retest mechanics as Breaker
//       (this is the same "M pattern / swing failure" construction, ICT
//       just treats it as repeatable rather than a one-time structural
//       event). Runs as an independent, more sensitive detection track:
//       its own (tighter, default 3/3) pivot strength so it catches the
//       minor intraday swing failures that a 5/5 major-structure pivot
//       would miss, its own zone cap/extension, its own colors and "Mit"
//       tag, and its own BUY/SELL toggles - all layered on the SAME
//       unicorn (FVG overlap), HTF confluence, retest, and SL/TP-ladder
//       engine Breaker already uses, so a Mitigation trade is built and
//       tracked identically once triggered. Zones still invalidate and
//       retire individually like a Breaker zone; the "constant, both
//       directions, all day" behavior you're after comes from how often a
//       *new* minor M-pattern forms at the tighter pivot setting, not from
//       one zone re-firing forever - that matches how the material
//       describes it recurring throughout the session rather than being a
//       single re-tradeable level.
//
//   v1.3 - corrected to the textbook ICT model, with toggles:
//     - Breaker box now anchors at the order-block candle (fixes placement).
//     - Unicorn rebuilt: by default the breaker must overlap a HIGHER-TF FVG
//       (default 15m, detected internally - not drawn; run the LE FVG/IFVG
//       Engine for the visual). Switchable to chart-TF displacement FVG
//       (classic same-TF unicorn) or loose any-overlap.
//     - Unicorn entry uses the OVERLAP POCKET (breaker FVG intersection) by
//       default, with SL beyond the pocket; switchable to full zone.
//     - HTF confluence: tag (default) / filter / off; EMA or structure read,
//       timeframe selectable (default 15m).
//
//   Set your own colors in the inputs - nothing is pre-tuned here.
indicator("LE Breaker v1.9.2", overlay = true, max_boxes_count = 500, max_lines_count = 500, max_labels_count = 500)

string TZ = "America/New_York"

// =====================================================================
// INPUTS
// =====================================================================
g_det   = "🧱 Detection"
g_uni   = "Confluence (Unicorn)"
g_reap  = "💀 Reaper Inversion FVG"
g_trig  = "Triggers"
g_risk  = "Stop / Targets"
g_sess  = "🕘 Session Filter"
g_htf   = "🧭 HTF Confluence"
g_vis   = "🎨 Visuals"
g_dash  = "🖥 Dashboard"
g_alert = "🔔 Alerts"
g_cln   = "🧹 Cleanup"
g_ob    = "📦 Order Blocks"

i_pivLeft  = input.int(5, "Pivot strength (left)", minval = 1, group = g_det)
i_pivRight = input.int(5, "Pivot strength (right)", minval = 1, group = g_det)
i_sweepOn  = input.bool(true, "Require liquidity sweep", group = g_det, tooltip = "Bullish: price must take out a prior swing low before the up-shift. Bearish: take out a prior swing high.")
i_mssClose = input.bool(true, "Require body close for MSS", group = g_det, tooltip = "Market structure shift must close through the level, not just wick. Strongly recommended ON.")
i_anchor   = input.string("Candle body", "Breaker zone anchor", options = ["Candle range", "Candle body"], group = g_det, tooltip = "Range = high-to-low of the failed candle. Body = open-to-close. Body is the ICT-textbook default - the material is explicit that the zone itself uses the body, even though the candle SELECTION looks at the full range.")
i_dedupe   = input.bool(true, "Avoid duplicate zones", group = g_det, tooltip = "Do not draw a new breaker on top of an existing valid one of the same direction. Cuts stacked near-identical zones.")
i_maxBrk   = input.int(5, "Max breakers to track", minval = 1, maxval = 60, group = g_det)
i_zoneExt  = input.int(40, "Zone extension (bars)", minval = 0, group = g_det)
i_lookMax  = input.int(50, "Detection lookback (bars)", minval = 10, maxval = 200, group = g_det)
i_sizeOn   = input.bool(false, "Filter by zone size", group = g_det, tooltip = "Only keep breaker zones within the min/max point range below.")
i_minSize  = input.float(0.0, "Min zone size (points)", minval = 0.0, group = g_det, tooltip = "Drop zones smaller than this. Cuts tiny noise zones.")
i_maxSize  = input.float(0.0, "Max zone size (points)", minval = 0.0, group = g_det, tooltip = "Drop zones larger than this. 0 = no maximum.")
i_invMode  = input.string("Zone edge", "Invalidation", options = ["Zone edge", "Swing extreme"], group = g_det, tooltip = "Zone edge = kill the breaker when price closes back through the zone. Swing extreme = keep it alive until price closes beyond the swing made between the sweep and the activation (deeper).")

g_mit = "🔁 Mitigation Block"
i_mitOn      = input.bool(true, "Enable Mitigation detection", group = g_mit, tooltip = "Same sweep -> structure-shift -> anchor-candle -> retest mechanics as Breaker, but tuned to catch the minor, constantly-repeating intraday swing failures (ICT's 'M pattern') instead of major one-time structure. Runs independently of Breaker above; both can fire on the same chart.")
i_mitPivLeft  = input.int(3, "Pivot strength (left)", minval = 1, group = g_mit, tooltip = "Deliberately tighter than Breaker's default (5/5) so it reacts to minor swing highs/lows - that's what makes it catch the repeating intraday pattern instead of only major structure.")
i_mitPivRight = input.int(3, "Pivot strength (right)", minval = 1, group = g_mit)
i_mitSweepOn  = input.bool(true, "Require liquidity sweep", group = g_mit)
i_mitMssClose = input.bool(true, "Require body close for MSS", group = g_mit)
i_mitAnchor   = input.string("Candle body", "Zone anchor", options = ["Candle range", "Candle body"], group = g_mit)
i_mitDedupe   = input.bool(true, "Avoid duplicate zones", group = g_mit)
i_mitMaxZones = input.int(6, "Max mitigation zones to track", minval = 1, maxval = 60, group = g_mit, tooltip = "Higher than Breaker's default since these form more often.")
i_mitZoneExt  = input.int(25, "Zone extension (bars)", minval = 0, group = g_mit)
i_mitLookMax  = input.int(30, "Detection lookback (bars)", minval = 5, maxval = 200, group = g_mit)
i_mitRearm    = input.bool(true, "Allow zone re-entry", group = g_mit)
i_mitMaxFires = input.int(1, "Max entries per zone", minval = 1, maxval = 5, group = g_mit, tooltip = "Default 1 (single-shot per zone, same discipline as a breaker) - the frequent, both-directions feel comes from how often a NEW minor M-pattern forms with tighter pivots, not from replaying the same zone.")
bool i_mitBuyOn = false
bool i_mitSellOn = false
i_mitBullFill = input.color(color.new(#29B6F6, 86), "Mit bull fill", group = g_mit, inline = "m1")
i_mitBullBrd  = input.color(color.new(#29B6F6, 25), "border", group = g_mit, inline = "m1")
i_mitBearFill = input.color(color.new(#EC407A, 86), "Mit bear fill", group = g_mit, inline = "m2")
i_mitBearBrd  = input.color(color.new(#EC407A, 25), "border", group = g_mit, inline = "m2")
i_mitLblOn    = input.bool(true, "Show zone labels", group = g_mit)
i_mitLblBull  = input.color(#29B6F6, "Mit bull label text", group = g_mit, inline = "mlt")
i_mitLblBear  = input.color(#EC407A, "Mit bear label text", group = g_mit, inline = "mlt")

bool i_uniOn = false
string i_uniMode = "HTF FVG"
string i_uniHtfTF = "15"
string i_uniEntry = "Overlap pocket"
int i_fvgWin = 30

i_reaperOn = input.bool(true, "Detect Reaper Inversion FVG", group = g_reap, tooltip = "The ICT Reaper PD Array: a fair value gap sitting within the breaker's own impulsive leg (the sweep-to-MSS move), located in discount (bullish breaker) or premium (bearish breaker) relative to that leg's range. The gap must be inside the leg AND on the cheap / expensive side of it.")
i_reapMinDist = input.float(0.0, "Min distance beyond equilibrium (0-0.5, x leg range)", minval = 0.0, maxval = 0.5, step = 0.05, group = g_reap, tooltip = "0 = the FVG just needs to be on the correct side of the leg's 50%. Higher = require it further into discount/premium (e.g. 0.2 = at least 20% of the leg's range beyond eq).")
bool i_reapPriority = false
i_reapCol = input.color(color.new(#7C4DFF, 70), "Reaper fill", inline = "rp", group = g_reap)
i_reapBrd = input.color(color.new(#7C4DFF, 15), "border", inline = "rp", group = g_reap)
float i_fvgMin = 0.0
string i_filter = "Show all"

bool i_buyOn = false
bool i_sellOn = false
string i_retest = "Close inside"
bool i_rearm = true
int i_maxFires = 2
bool i_cdOn = true
int i_cd = 5

float i_slBuf = 2.0
string i_tpMode = "R multiple"
int i_numTP = 3
float i_rrStep = 1.0
int i_atrLen = 14
float i_atrMult = 1.5
float i_ptStep = 20.0
int i_maxTrades = 3
bool i_showTP = false
int i_tpMaxAge = 90
bool i_ceOn = false

i_sessOn   = input.bool(false, "Restrict to sessions", group = g_sess, tooltip = "When ON, a breaker is only plotted if it confirms inside one of the enabled killzones below. All times New York (ET).")
i_kzLDN    = input.bool(true, "London killzone", group = g_sess, inline = "ldn")
i_ldnSess  = input.session("0200-0500", "", group = g_sess, inline = "ldn")
i_kzAM     = input.bool(true, "NY AM killzone", group = g_sess, inline = "am")
i_amSess   = input.session("0700-1000", "", group = g_sess, inline = "am")
i_kzPM     = input.bool(true, "NY PM killzone", group = g_sess, inline = "pm")
i_pmSess   = input.session("1330-1600", "", group = g_sess, inline = "pm")

i_confMode = input.string("Tag", "HTF confluence", options = ["Off", "Tag", "Filter"], group = g_htf, tooltip = "Tag = mark which breakers align with the higher timeframe (hides nothing). Filter = only show/trade aligned breakers. Off = ignore.")
i_confTF   = input.timeframe("15", "HTF confluence timeframe", group = g_htf)
i_confWay  = input.string("EMA", "Alignment method", options = ["EMA", "Structure"], group = g_htf, tooltip = "EMA = price on the correct side of the HTF EMA (clean, steady). Structure = HTF making higher highs/lows (bull) or lower highs/lows (bear); purer but choppier.")`;
