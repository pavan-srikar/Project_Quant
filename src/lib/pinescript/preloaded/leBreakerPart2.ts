export const LE_BREAKER_PART_2 = `i_confEma  = input.int(50, "HTF EMA length", minval = 1, group = g_htf)

i_bullFill = input.color(color.new(#1FA85A, 86), "Bull breaker fill", group = g_vis, inline = "b1")
i_bullBrd  = input.color(color.new(#1FA85A, 25), "border", group = g_vis, inline = "b1")
i_bearFill = input.color(color.new(#E24B4A, 86), "Bear breaker fill", group = g_vis, inline = "b2")
i_bearBrd  = input.color(color.new(#E24B4A, 25), "border", group = g_vis, inline = "b2")
color i_uniBrd = color.new(#FFD600, 0)
color i_doneCol = color.new(color.gray, 45)
i_borderW  = input.int(1, "Zone border thickness", minval = 1, maxval = 5, group = g_vis)
i_lblOn    = input.bool(true, "Show zone labels", group = g_vis)
i_lblBull  = input.color(#1FA85A, "Bull label text", group = g_vis, inline = "lt")
i_lblBear  = input.color(#E24B4A, "Bear label text", group = g_vis, inline = "lt")

i_dashOn   = input.bool(true, "Show dashboard", group = g_dash)
i_dashPos  = input.string("Middle Right", "Position", options = ["Top Right", "Top Center", "Top Left", "Middle Right", "Middle Center", "Middle Left", "Bottom Right", "Bottom Center", "Bottom Left"], group = g_dash)
i_dashSz   = input.string("Small", "Size", options = ["Tiny", "Small", "Normal"], group = g_dash)

i_brkOn     = input.bool(true, "Enable Breaker detection", group = g_cln, tooltip = "OFF = no new breakers (existing ones finish their life). Use it to look at only order blocks and mitigations.")
i_starMode  = input.string("Test count", "Stars show", options = ["Test count", "Quality grade"], group = g_cln, tooltip = "Test count = every star starts hollow and turns solid each time price comes back to test the zone (5 max). Quality grade = solid stars for the confluences the zone formed with: Order Block 0-4 (FVG in the leg, liquidity sweep, HTF aligned, in discount/premium), Breaker/Mitigation 0-3 (unicorn, HTF aligned, Reaper). Note: in ICT terms a fresh, untested zone is usually the strongest - a zone with many tests has had its orders used up.")
i_lblMode   = input.string("Compact", "Zone label detail", options = ["Compact", "Full"], group = g_cln, tooltip = "Compact = name and stars only. Full also adds * (unicorn), REAPER and HTF tags.")
i_lblSz     = input.string("Small", "Zone label size", options = ["Tiny", "Small", "Normal"], group = g_cln)
i_starsOn   = input.bool(false, "Show test / grade stars in zone text", group = g_cln, tooltip = "OFF (default) = the zone text is just the name, e.g. Bullish Breaker. ON = adds the star row set by 'Stars show' (printed as * and -).")
i_txtPos    = input.string("Bottom", "Zone text position (far right of box)", options = ["Bottom", "Middle", "Top"], group = g_cln)
i_tipOn     = input.bool(false, "Hover info dots on zones", group = g_cln, tooltip = "Puts a small i on every zone (and on the purple Reaper bar). Hover it to read what the zone is, how many times it was tested and how to use it.")
i_txtStack  = input.bool(true, "Offset zone text when zones stack", group = g_cln, tooltip = "When two or more zones sit at about the same price, their names would print on top of each other. ON = the first keeps the far right, the next moves to the middle of the box, the next to the left side.")
i_txtGap    = input.float(2.0, "Stack distance (x ATR)", minval = 0.0, step = 0.5, group = g_cln, tooltip = "Zone texts closer than this many ATRs in price count as stacked. Raise it if names still touch, lower it if they offset too eagerly.")
i_dimTested = input.bool(false, "Fade a zone a little with each test", group = g_cln)
i_zoneMaxAge = input.int(400, "Remove zones older than N bars (0 = never)", minval = 0, maxval = 5000, group = g_cln, tooltip = "Zones that never got invalidated still disappear after this many bars so old levels do not pile up.")

i_obOn     = input.bool(true, "Enable Order Blocks", group = g_ob)
i_obDisp   = input.float(1.0, "Displacement (x ATR body)", minval = 0.0, step = 0.1, group = g_ob, tooltip = "The move that breaks structure must contain a candle body at least this many ATRs (looks at the break candle and the two before it). 0 = no displacement needed. Raise it for fewer, stronger blocks.")
i_obLook   = input.int(30, "Detection lookback (bars)", minval = 5, maxval = 200, group = g_ob)
i_obAnchor = input.string("Candle body", "Zone anchor", options = ["Candle range", "Candle body"], group = g_ob)
i_obMax    = input.int(5, "Max order blocks to track", minval = 1, maxval = 40, group = g_ob)
i_obExt    = input.int(40, "Zone extension (bars)", minval = 0, group = g_ob)
i_obDedupe = input.bool(true, "Avoid duplicate zones", group = g_ob)
i_obStyle  = input.string("Dashed", "Box border style", options = ["Dashed", "Dotted", "Solid"], group = g_ob, tooltip = "Dashed keeps order blocks visually different from the solid breaker and mitigation boxes.")
i_obLblOn  = input.bool(true, "Show zone labels", group = g_ob)
i_obBullFill = input.color(color.new(#00BFA5, 86), "Bull OB fill", group = g_ob, inline = "o1")
i_obBullBrd  = input.color(color.new(#00BFA5, 25), "border", group = g_ob, inline = "o1")
i_obBearFill = input.color(color.new(#FF7043, 86), "Bear OB fill", group = g_ob, inline = "o2")
i_obBearBrd  = input.color(color.new(#FF7043, 25), "border", group = g_ob, inline = "o2")
i_obLblBull  = input.color(#00BFA5, "Bull OB label text", group = g_ob, inline = "olt")
i_obLblBear  = input.color(#FF7043, "Bear OB label text", group = g_ob, inline = "olt")


// =====================================================================
// TYPES
// =====================================================================
type Breaker
    box   bx
    line  ce
    label lb
    float top
    float bot
    bool  bull
    bool  uni
    bool  trig
    bool  valid
    bool  armed
    int   fires
    float swing
    float pkTop
    float pkBot
    int   bornBar
    bool  reaper
    float reapTop
    float reapBot
    box   reapBx
    int   kind
    int   grade
    int   gmax
    bool  aligned
    int   tests
    bool  inside
    color fillC
    float baseTr

type Trade
    bool         bull
    float        entry
    float        sl
    array<float> tps
    line         eLn
    line         sLn
    label        eLb
    label        sLb
    array<line>  tpLn
    array<label> tpLb
    int          hits
    bool         done
    bool         won
    int          bornBar
    int          doneBar

var array<Breaker> brks   = array.new<Breaker>()
var array<Breaker> mits   = array.new<Breaker>()
var array<Breaker> obs    = array.new<Breaker>()
var array<Trade>   trades = array.new<Trade>()

// =====================================================================
// HELPERS
// =====================================================================
f_dpos() =>
    i_dashPos == "Top Right" ? position.top_right : i_dashPos == "Top Center" ? position.top_center : i_dashPos == "Top Left" ? position.top_left : i_dashPos == "Middle Right" ? position.middle_right : i_dashPos == "Middle Center" ? position.middle_center : i_dashPos == "Middle Left" ? position.middle_left : i_dashPos == "Bottom Right" ? position.bottom_right : i_dashPos == "Bottom Center" ? position.bottom_center : position.bottom_left

f_dsz() => i_dashSz == "Tiny" ? size.tiny : i_dashSz == "Normal" ? size.normal : size.small

f_bstyle() => i_obStyle == "Dashed" ? line.style_dashed : i_obStyle == "Dotted" ? line.style_dotted : line.style_solid

f_zsz() => i_lblSz == "Tiny" ? size.tiny : i_lblSz == "Normal" ? size.normal : size.small

f_stars(int filled, int total) =>
    int f = math.max(0, math.min(filled, total))
    string onS  = "*"
    string offS = "-"
    str.repeat(onS, f) + str.repeat(offS, total - f)

f_zoneLbl(Breaker b) =>
    string nm = b.kind == 2 ? (b.bull ? "Bullish Order Block" : "Bearish Order Block") : b.kind == 1 ? (b.bull ? "Bullish Mitigation" : "Bearish Mitigation") : (b.bull ? "Bullish Breaker" : "Bearish Breaker")
    bool tm = i_starMode == "Test count"
    string s = nm
    if i_starsOn
        s := s + " " + f_stars(tm ? b.tests : b.grade, tm ? 5 : b.gmax)
    if i_lblMode == "Full"
        s := s + (b.uni ? " *" : "") + (b.reaper ? " REAPER" : "") + (i_confMode == "Tag" and b.aligned ? " HTF" : "")
    if i_starsOn and not tm and b.tests > 0
        s := s + " - tested " + str.tostring(b.tests) + "x"
    s

f_tip(Breaker b) =>
    string nm = b.kind == 2 ? (b.bull ? "Bullish Order Block" : "Bearish Order Block") : b.kind == 1 ? (b.bull ? "Bullish Mitigation Block" : "Bearish Mitigation Block") : (b.bull ? "Bullish Breaker" : "Bearish Breaker")
    string how = b.bull ? "Look for LONGS on a retest into it." : "Look for SHORTS on a retest into it."
    string what = ""
    if b.kind == 2
        what := "Last opposite candle before a strong displacement that broke structure. Institutions left orders there. Fresh = strongest, every retest weakens it, and a close through it kills it. Grade counts: FVG left behind, liquidity sweep first, HTF trend aligned, discount (bull) or premium (bear) location."
    else if b.kind == 1
        what := "A tighter, smaller-pivot version of a breaker: price failed to make a new extreme, broke structure the other way, and the last opposing candle flips its role. Earlier but weaker than a full breaker."
    else
        what := "A failed order block: price swept liquidity, broke structure the other way (MSS) and closed through the old block, so it flips role. Old " + (b.bull ? "resistance now acts as support." : "support now acts as resistance.")
    string t = nm + "\\n" + what + "\\n" + how + " Confirm with your levels, skip it if price already ran through the middle."
    t := t + "\\nTests so far: " + str.tostring(b.tests) + " (fewer = stronger)"
    if b.uni
        t := t + "\\nYellow border = UNICORN: overlaps a higher-timeframe FVG, the highest quality tier."
    if b.reaper
        t := t + "\\nPURPLE BAR = REAPER FVG: a fair value gap inside the sweep-to-MSS leg, on the cheap side (discount for bulls, premium for bears). It is the tightest entry pocket in the zone."
    t

f_zval() => i_txtPos == "Top" ? text.align_top : i_txtPos == "Middle" ? text.align_center : text.align_bottom

// writes the zone name as plain text inside the box, far right (no label object)
f_setZoneText(Breaker b) =>
    bool on = b.kind == 2 ? i_obLblOn : b.kind == 1 ? i_mitLblOn : i_lblOn
    color tc = b.kind == 2 ? (b.bull ? i_obLblBull : i_obLblBear) : b.kind == 1 ? (b.bull ? i_mitLblBull : i_mitLblBear) : (b.bull ? i_lblBull : i_lblBear)
    if not na(b.bx)
        box.set_text(b.bx, on ? f_zoneLbl(b) : "")
        box.set_text_color(b.bx, tc)
        box.set_text_size(b.bx, f_zsz())
        box.set_text_halign(b.bx, text.align_right)
        box.set_text_valign(b.bx, f_zval())
        if i_tipOn
            float ty = b.reaper and not na(b.reapTop) and not na(b.reapBot) ? (b.reapTop + b.reapBot) / 2.0 : (b.top + b.bot) / 2.0
            if na(b.lb)
                b.lb := label.new(box.get_left(b.bx), ty, "i", xloc = xloc.bar_index, style = label.style_label_center, color = color.new(#38B6FF, 35), textcolor = color.white, size = size.tiny, tooltip = f_tip(b))
            if not na(b.lb)
                label.set_tooltip(b.lb, f_tip(b))

f_anchor(Breaker z) => i_txtPos == "Top" ? z.top : i_txtPos == "Middle" ? (z.top + z.bot) / 2.0 : z.bot

f_collect(array<Breaker> src, array<Breaker> dst) =>
    int n = array.size(src)
    if n > 0
        for i = 0 to n - 1
            Breaker z = array.get(src, i)
            if z.valid and not na(z.bx)
                array.push(dst, z)

// counts a new test each time price comes back into the zone from outside
f_testZone(Breaker b) =>
    bool hit = false
    if bar_index > b.bornBar
        bool ov = b.bull ? low <= b.top : high >= b.bot
        if ov and not b.inside
            b.tests += 1
            hit := true
        b.inside := ov
    hit

f_applyTests(Breaker b) =>
    if i_starsOn
        f_setZoneText(b)
    if i_dimTested and not na(b.bx)
        box.set_bgcolor(b.bx, color.new(b.fillC, math.min(97, b.baseTr + b.tests * 5)))

f_bullBreaker(int win) =>
    int lowOff = 0
    float lo = low[0]
    for k = 1 to win
        if k < bar_index and low[k] < lo
            lo := low[k]
            lowOff := k
    int idx = -1
    for k = lowOff to win
        if idx == -1 and k < bar_index and close[k] > open[k]
            idx := k
    idx

f_bearBreaker(int win) =>
    int hiOff = 0
    float hi = high[0]
    for k = 1 to win
        if k < bar_index and high[k] > hi
            hi := high[k]
            hiOff := k
    int idx = -1
    for k = hiOff to win
        if idx == -1 and k < bar_index and close[k] < open[k]
            idx := k
    idx

f_fvgOverlap(bool bull, float zt, float zb) =>
    bool found = false
    for k = 0 to i_fvgWin
        if not found and (k + 2) < bar_index
            if bull
                float lo = high[k + 2]
                float hi = low[k]
                if hi > lo and (hi - lo) >= i_fvgMin and not (hi < zb or lo > zt)
                    found := true
            else
                float lo = high[k]
                float hi = low[k + 2]
                if hi > lo and (hi - lo) >= i_fvgMin and not (hi < zb or lo > zt)
                    found := true
    found

f_dupZone(array<Breaker> arr, bool bull, float zt, float zb) =>
    bool dup = false
    int n = array.size(arr)
    if n > 0
        for i = 0 to n - 1
            Breaker b = array.get(arr, i)
            if b.valid and b.bull == bull and not (zt < b.bot or zb > b.top)
                dup := true
    dup

f_inSess(string s) => not na(time(timeframe.period, s, TZ))
f_inAnySession() => not i_sessOn or (i_kzLDN and f_inSess(i_ldnSess)) or (i_kzAM and f_inSess(i_amSess)) or (i_kzPM and f_inSess(i_pmSess))

float atrVal = ta.atr(i_atrLen)

// =====================================================================
// HTF FVG (internal, for unicorn HTF mode - not drawn)
// Tracks the most-recent unfilled higher-TF bull and bear FVG.
// =====================================================================
float htfH1 = na
float htfL1 = na
float htfH3 = na
float htfL3 = na
bool newHtfFvg = false

var float htfBullTop = na
var float htfBullBot = na
var float htfBearTop = na
var float htfBearBot = na

if newHtfFvg and not na(htfH3) and not na(htfL1)
    // bull FVG: prev htf low above the htf high 3 bars back - now also
    // checks i_fvgMin, same as the other two unicorn modes already did.
    // Previously this was the only one of the three that skipped the size
    // filter entirely, so a 1-tick HTF gap counted the same as a real one.
    if htfL1 > htfH3 and (htfL1 - htfH3) >= i_fvgMin
        htfBullTop := htfL1
        htfBullBot := htfH3
    // bear FVG: prev htf high below the htf low 3 bars back
    if htfH1 < htfL3 and (htfL3 - htfH1) >= i_fvgMin
        htfBearTop := htfL3
        htfBearBot := htfH1
// mitigate (clear) once price fully trades through
if not na(htfBullBot) and low < htfBullBot`;
