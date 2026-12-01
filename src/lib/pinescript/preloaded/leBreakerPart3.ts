export const LE_BREAKER_PART_3 = `    htfBullTop := na
    htfBullBot := na
if not na(htfBearTop) and high > htfBearTop
    htfBearTop := na
    htfBearBot := na

// =====================================================================
// HTF CONFLUENCE (alignment read on the HTF)
// =====================================================================
float htfEma = request.security(syminfo.tickerid, i_confTF, ta.ema(close, i_confEma), lookahead = barmerge.lookahead_off)
[cH, cL] = request.security(syminfo.tickerid, i_confTF, [high, low], lookahead = barmerge.lookahead_off)
bool htfStructBull = not na(cH) and not na(cH[1]) and cH > cH[1] and cL > cL[1]
bool htfStructBear = not na(cH) and not na(cH[1]) and cH < cH[1] and cL < cL[1]
f_confOk(bool bull) =>
    bool ok = true
    if i_confMode != "Off"
        if i_confWay == "EMA"
            ok := na(htfEma) ? true : (bull ? close > htfEma : close < htfEma)
        else
            ok := bull ? htfStructBull : htfStructBear
    ok

// =====================================================================
// UNICORN (3 modes) -> returns [isUnicorn, pocketTop, pocketBot]
// =====================================================================
f_unicorn(bool bull, float zt, float zb, int win) =>
    bool isU = false
    float pt = na
    float pb = na
    if i_uniOn
        if i_uniMode == "HTF FVG"
            float ft = bull ? htfBullTop : htfBearTop
            float fb = bull ? htfBullBot : htfBearBot
            if not na(ft) and not na(fb) and not (zt < fb or zb > ft)
                isU := true
                pt := math.min(zt, ft)
                pb := math.max(zb, fb)
        else
            int w = i_uniMode == "Chart-TF displacement" ? math.max(3, win) : i_fvgWin
            for k = 0 to w
                if not isU and (k + 2) < bar_index
                    float lo = bull ? high[k + 2] : high[k]
                    float hi = bull ? low[k] : low[k + 2]
                    if hi > lo and (hi - lo) >= i_fvgMin and not (hi < zb or lo > zt)
                        isU := true
                        pt := math.min(zt, hi)
                        pb := math.max(zb, lo)
    [isU, pt, pb]

f_reaperFvg(bool bull, int legBars, float sweepLvl) =>
    bool  found = false
    float rTop  = na
    float rBot  = na
    float legOpp = bull ? high[legBars] : low[legBars]
    for i = 0 to legBars
        if bull
            legOpp := math.max(legOpp, high[i])
        else
            legOpp := math.min(legOpp, low[i])
    if i_reaperOn and legBars >= 3
        for i = 1 to legBars - 2
            if not found
                if bull and low[i] > high[i + 2]
                    found := true
                    rTop  := low[i]
                    rBot  := high[i + 2]
                else if not bull and high[i] < low[i + 2]
                    found := true
                    rTop  := low[i + 2]
                    rBot  := high[i]
    bool okZone = false
    if found
        float legHi = bull ? legOpp : sweepLvl
        float legLo = bull ? sweepLvl : legOpp
        float rng   = legHi - legLo
        float eq    = (legHi + legLo) / 2.0
        float fvgMid = (rTop + rBot) / 2.0
        okZone := rng > 0 and (bull ? fvgMid < eq - i_reapMinDist * rng : fvgMid > eq + i_reapMinDist * rng)
    bool ok = found and okZone
    [ok, ok ? rTop : na, ok ? rBot : na]

// =====================================================================
// PIVOT + SWEEP STATE
// =====================================================================
float ph = ta.pivothigh(i_pivLeft, i_pivRight)
float pl = ta.pivotlow(i_pivLeft, i_pivRight)

var float lastPH = na
var float lastPL = na
if not na(ph)
    lastPH := ph
if not na(pl)
    lastPL := pl

var bool sweptLow  = false
var bool sweptHigh = false
var float sweepLoLvl = na
var float sweepHiLvl = na

if not na(lastPL) and low < lastPL
    sweepLoLvl := sweptLow ? math.min(sweepLoLvl, low) : low
    sweptLow := true
if not na(lastPH) and high > lastPH
    sweepHiLvl := sweptHigh ? math.max(sweepHiLvl, high) : high
    sweptHigh := true

bool sweepOkBull = not i_sweepOn or sweptLow
bool sweepOkBear = not i_sweepOn or sweptHigh
bool snapSweptLow  = sweptLow
bool snapSweptHigh = sweptHigh

// =====================================================================
// BREAKER DETECTION
// =====================================================================
var int lastTrigBar = na

f_addBreaker(bool bull, float zt, float zb, float swing, int obOff) =>
    bool sizeBad = i_sizeOn and ((zt - zb) < i_minSize or (i_maxSize > 0 and (zt - zb) > i_maxSize))
    bool confBad = i_confMode == "Filter" and not f_confOk(bull)
    bool skip = (i_dedupe and f_dupZone(brks, bull, zt, zb)) or not f_inAnySession() or sizeBad or confBad
    if not skip
        int leftX = bar_index - obOff
        int rt = bar_index + i_zoneExt
        color fill = bull ? i_bullFill : i_bearFill
        color brd  = bull ? i_bullBrd  : i_bearBrd
        [uni, pkT, pkB] = f_unicorn(bull, zt, zb, obOff)
        [rp, rTop, rBot] = f_reaperFvg(bull, obOff, swing)
        bool aligned = f_confOk(bull)
        bool show = i_filter == "Show all" or uni
        box  nb = na
        line nc = na
        label nl = na
        box  rb = na
        if show
            nb := box.new(leftX, zt, rt, zb, border_color = uni ? i_uniBrd : brd, border_width = uni ? i_borderW + 1 : i_borderW, bgcolor = fill)
            if i_ceOn
                float mid = (zt + zb) / 2.0
                nc := line.new(leftX, mid, rt, mid, color = color.new(color.gray, 35), style = line.style_dotted, width = 1)
            if rp
                rb := box.new(bar_index - obOff, rTop, rt, rBot, xloc = xloc.bar_index, bgcolor = i_reapCol, border_color = i_reapBrd, border_width = 1, text = "Reaper FVG", text_size = size.tiny, text_color = color.white, text_halign = text.align_left)
        Breaker b = Breaker.new(nb, nc, nl, zt, zb, bull, uni, false, true, true, 0, swing, pkT, pkB, bar_index, rp, rTop, rBot, rb, 0, (uni ? 1 : 0) + ((i_confMode != "Off" and aligned) ? 1 : 0) + (rp ? 1 : 0), 3, i_confMode != "Off" and aligned, 0, false, fill, color.t(fill))
        f_setZoneText(b)
        array.push(brks, b)
        while array.size(brks) > i_maxBrk
            Breaker old = array.shift(brks)
            if not na(old.bx)
                box.delete(old.bx)
            if not na(old.ce)
                line.delete(old.ce)
            if not na(old.lb)
                label.delete(old.lb)
            if not na(old.reapBx)
                box.delete(old.reapBx)

f_addMitigation(bool bull, float zt, float zb, float swing, int obOff) =>
    bool sizeBad = i_sizeOn and ((zt - zb) < i_minSize or (i_maxSize > 0 and (zt - zb) > i_maxSize))
    bool confBad = i_confMode == "Filter" and not f_confOk(bull)
    bool skip = (i_mitDedupe and f_dupZone(mits, bull, zt, zb)) or not f_inAnySession() or sizeBad or confBad
    if not skip
        int leftX = bar_index - obOff
        int rt = bar_index + i_mitZoneExt
        color fill = bull ? i_mitBullFill : i_mitBearFill
        color brd  = bull ? i_mitBullBrd  : i_mitBearBrd
        [uni, pkT, pkB] = f_unicorn(bull, zt, zb, obOff)
        [rp, rTop, rBot] = f_reaperFvg(bull, obOff, swing)
        bool aligned = f_confOk(bull)
        bool show = i_filter == "Show all" or uni
        box  nb = na
        line nc = na
        label nl = na
        box  rb = na
        if show
            nb := box.new(leftX, zt, rt, zb, border_color = uni ? i_uniBrd : brd, border_width = uni ? i_borderW + 1 : i_borderW, bgcolor = fill)
            if i_ceOn
                float mid = (zt + zb) / 2.0
                nc := line.new(leftX, mid, rt, mid, color = color.new(color.gray, 35), style = line.style_dotted, width = 1)
            if rp
                rb := box.new(bar_index - obOff, rTop, rt, rBot, xloc = xloc.bar_index, bgcolor = i_reapCol, border_color = i_reapBrd, border_width = 1, text = "Reaper FVG", text_size = size.tiny, text_color = color.white, text_halign = text.align_left)
        Breaker b = Breaker.new(nb, nc, nl, zt, zb, bull, uni, false, true, true, 0, swing, pkT, pkB, bar_index, rp, rTop, rBot, rb, 1, (uni ? 1 : 0) + ((i_confMode != "Off" and aligned) ? 1 : 0) + (rp ? 1 : 0), 3, i_confMode != "Off" and aligned, 0, false, fill, color.t(fill))
        f_setZoneText(b)
        array.push(mits, b)
        while array.size(mits) > i_mitMaxZones
            Breaker old = array.shift(mits)
            if not na(old.bx)
                box.delete(old.bx)
            if not na(old.ce)
                line.delete(old.ce)
            if not na(old.lb)
                label.delete(old.lb)
            if not na(old.reapBx)
                box.delete(old.reapBx)

// =====================================================================
// ORDER BLOCKS
// =====================================================================
f_bullOB(int win) =>
    int lowOff = 0
    float lo = low[0]
    for k = 1 to win
        if k < bar_index and low[k] < lo
            lo := low[k]
            lowOff := k
    int idx = -1
    for k = lowOff to win
        if idx == -1 and k < bar_index and close[k] < open[k]
            idx := k
    [idx, lowOff]

f_bearOB(int win) =>
    int hiOff = 0
    float hi = high[0]
    for k = 1 to win
        if k < bar_index and high[k] > hi
            hi := high[k]
            hiOff := k
    int idx = -1
    for k = hiOff to win
        if idx == -1 and k < bar_index and close[k] > open[k]
            idx := k
    [idx, hiOff]

f_obFvg(bool bull, int span) =>
    bool found = false
    for k = 0 to math.max(span - 2, 0)
        if not found and (k + 2) < bar_index
            if bull
                found := low[k] > high[k + 2]
            else
                found := high[k] < low[k + 2]
    found

f_addOB(bool bull, float zt, float zb, int obOff, int extOff, bool swept) =>
    bool sizeBad = i_sizeOn and ((zt - zb) < i_minSize or (i_maxSize > 0 and (zt - zb) > i_maxSize))
    bool confBad = i_confMode == "Filter" and not f_confOk(bull)
    bool skip = (i_obDedupe and f_dupZone(obs, bull, zt, zb)) or not f_inAnySession() or sizeBad or confBad
    if not skip
        float hiLeg = high[0]
        float loLeg = low[0]
        for k = 0 to extOff
            hiLeg := math.max(hiLeg, high[k])
            loLeg := math.min(loLeg, low[k])
        float mid = (zt + zb) / 2.0
        float eq  = (hiLeg + loLeg) / 2.0
        bool htfOk = i_confMode != "Off" and f_confOk(bull)
        bool fvgOk = f_obFvg(bull, obOff)
        bool inDisc = bull ? mid < eq : mid > eq
        int grade = (fvgOk ? 1 : 0) + (swept ? 1 : 0) + (htfOk ? 1 : 0) + (inDisc ? 1 : 0)
        int leftX = bar_index - obOff
        int rt = bar_index + i_obExt
        color fill = bull ? i_obBullFill : i_obBearFill
        color brd  = bull ? i_obBullBrd  : i_obBearBrd
        box   nb = box.new(leftX, zt, rt, zb, border_color = brd, border_width = i_borderW, border_style = f_bstyle(), bgcolor = fill)
        line  nc = na
        label nl = na
        box   rb = na
        float nf = na
        Breaker b = Breaker.new(nb, nc, nl, zt, zb, bull, false, false, true, true, 0, nf, nf, nf, bar_index, false, nf, nf, rb, 2, grade, 4, htfOk, 0, false, fill, color.t(fill))
        f_setZoneText(b)
        array.push(obs, b)
        while array.size(obs) > i_obMax
            Breaker old = array.shift(obs)
            if not na(old.bx)
                box.delete(old.bx)
            if not na(old.lb)
                label.delete(old.lb)

// =====================================================================
// MITIGATION DETECTION
// =====================================================================
float mph = ta.pivothigh(i_mitPivLeft, i_mitPivRight)
float mpl = ta.pivotlow(i_mitPivLeft, i_mitPivRight)

var float lastMPH = na
var float lastMPL = na
if not na(mph)
    lastMPH := mph
if not na(mpl)
    lastMPL := mpl

var bool sweptLowM  = false`;
