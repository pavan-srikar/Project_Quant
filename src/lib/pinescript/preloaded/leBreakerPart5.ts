export const LE_BREAKER_PART_5 = `                        f_newTrade(false, entry, sl)
                        sellNow := true
                        uniSell := b.uni
                        lastTrigBar := bar_index
                        lastSig := (useReaper ? "SELL * REAPER @ " : b.uni ? "SELL * UNICORN @ " : "SELL @ ") + str.tostring(math.round_to_mintick(entry))
        array.set(brks, i, b)

// =====================================================================
// MITIGATION ZONE UPDATE
// =====================================================================
var string lastSigMit = ""
var bool   mitBuyNow  = false
var bool   mitSellNow = false
var bool   mitUniBuy  = false
var bool   mitUniSell = false
mitBuyNow  := false
mitSellNow := false
mitUniBuy  := false
mitUniSell := false

var int mitLastTrigBar = na
bool mitCdOk = not i_cdOn or na(mitLastTrigBar) or (bar_index - mitLastTrigBar) >= i_cd

int nM = array.size(mits)
if nM > 0
    for i = 0 to nM - 1
        Breaker b = array.get(mits, i)
        if b.valid
            if not na(b.bx)
                box.set_right(b.bx, rightX)
            if not na(b.ce)
                line.set_x2(b.ce, rightX)
            if not na(b.reapBx)
                box.set_right(b.reapBx, rightX)
            bool invBull = i_invMode == "Swing extreme" and not na(b.swing) ? close < b.swing : close < b.bot
            bool invBear = i_invMode == "Swing extreme" and not na(b.swing) ? close > b.swing : close > b.top
            bool aged = i_zoneMaxAge > 0 and (bar_index - b.bornBar) > i_zoneMaxAge
            if (b.bull and invBull) or aged
                b.valid := false
                if not na(b.bx)
                    box.delete(b.bx)
                if not na(b.ce)
                    line.delete(b.ce)
                if not na(b.lb)
                    label.delete(b.lb)
                if not na(b.reapBx)
                    box.delete(b.reapBx)
            else if not b.bull and invBear
                b.valid := false
                if not na(b.bx)
                    box.delete(b.bx)
                if not na(b.ce)
                    line.delete(b.ce)
                if not na(b.lb)
                    label.delete(b.lb)
                if not na(b.reapBx)
                    box.delete(b.reapBx)
            else
                if f_testZone(b)
                    f_applyTests(b)
                if not b.armed and i_mitRearm
                    if (b.bull and close > b.top) or (not b.bull and close < b.bot)
                        b.armed := true
                int mitMaxFires = i_mitRearm ? i_mitMaxFires : 1
                bool canFire = b.armed and b.fires < mitMaxFires
                bool useReaper = i_reapPriority and b.reaper and not na(b.reapTop) and not na(b.reapBot)
                bool usePocket = not useReaper and b.uni and i_uniEntry == "Overlap pocket" and not na(b.pkTop) and not na(b.pkBot)
                float useTop = useReaper ? b.reapTop : usePocket ? b.pkTop : b.top
                float useBot = useReaper ? b.reapBot : usePocket ? b.pkBot : b.bot
                bool inZone = i_retest == "Wick touch" ? (low <= useTop and high >= useBot) : (close <= useTop and close >= useBot)
                bool passFilter = i_filter == "Show all" or b.uni
                if canFire and inZone and passFilter and mitCdOk
                    if b.bull and i_mitBuyOn
                        b.trig  := true
                        b.armed := false
                        b.fires := b.fires + 1
                        float entry = close
                        float sl = useBot - i_slBuf
                        f_newTrade(true, entry, sl)
                        mitBuyNow := true
                        mitUniBuy := b.uni
                        mitLastTrigBar := bar_index
                        lastSigMit := (b.uni ? "MIT BUY * UNICORN @ " : "MIT BUY @ ") + str.tostring(math.round_to_mintick(entry))
                    else if not b.bull and i_mitSellOn
                        b.trig  := true
                        b.armed := false
                        b.fires := b.fires + 1
                        float entry = close
                        float sl = useTop + i_slBuf
                        f_newTrade(false, entry, sl)
                        mitSellNow := true
                        mitUniSell := b.uni
                        mitLastTrigBar := bar_index
                        lastSigMit := (b.uni ? "MIT SELL * UNICORN @ " : "MIT SELL @ ") + str.tostring(math.round_to_mintick(entry))
        array.set(mits, i, b)

// =====================================================================
// ORDER BLOCK UPDATE
// =====================================================================
bool obTestBull = false
bool obTestBear = false
int nO = array.size(obs)
if nO > 0
    for i = nO - 1 to 0
        Breaker b = array.get(obs, i)
        bool kill = (b.bull ? close < b.bot : close > b.top) or (i_zoneMaxAge > 0 and (bar_index - b.bornBar) > i_zoneMaxAge)
        if kill
            if not na(b.bx)
                box.delete(b.bx)
            if not na(b.lb)
                label.delete(b.lb)
            array.remove(obs, i)
        else
            if not na(b.bx)
                box.set_right(b.bx, bar_index + i_obExt)
            if f_testZone(b)
                f_applyTests(b)
                if b.bull
                    obTestBull := true
                else
                    obTestBear := true
            array.set(obs, i, b)

// ---- stacked zone text: offset sideways so names never print on top of each other
if barstate.islast and i_txtStack
    array<Breaker> allZ = array.new<Breaker>()
    f_collect(brks, allZ)
    f_collect(mits, allZ)
    f_collect(obs, allZ)
    int nZ = array.size(allZ)
    if nZ > 0
        for i = 0 to nZ - 1
            Breaker zi = array.get(allZ, i)
            int slot = 0
            if i > 0
                for j = 0 to i - 1
                    Breaker zj = array.get(allZ, j)
                    if math.abs(f_anchor(zi) - f_anchor(zj)) <= i_txtGap * nz(atrVal, 0.0)
                        slot += 1
            if i_tipOn and not na(zi.lb)
                label.set_tooltip(zi.lb, f_tip(zi))
            box.set_text_halign(zi.bx, slot == 0 ? text.align_right : slot == 1 ? text.align_center : text.align_left)

// =====================================================================
// TRADE STATUS STRING
// =====================================================================
f_tradeStatus() =>
    int n = array.size(trades)
    string s = "None yet"
    if n > 0
        Trade t = array.get(trades, n - 1)
        string dir = t.bull ? "LONG" : "SHORT"
        if not t.done
            s := dir + " live: " + (t.hits > 0 ? "TP" + str.tostring(t.hits) + " hit" : "open")
        else if t.won
            s := dir + " WON (TP" + str.tostring(array.size(t.tps)) + ")"
        else
            s := dir + " stopped" + (t.hits > 0 ? " (after TP" + str.tostring(t.hits) + ")" : "")
    s

f_tradeStatusCol() =>
    int n = array.size(trades)
    color c = color.new(#555555, 40)
    if n > 0
        Trade t = array.get(trades, n - 1)
        c := not t.done ? color.new(#FFD600, 15) : t.won ? color.new(#1FA85A, 15) : color.new(#E24B4A, 15)
    c

// =====================================================================
// DASHBOARD
// =====================================================================
var table dash = na
if i_dashOn and barstate.islast
    table.delete(dash)
    dash := table.new(f_dpos(), 2, 7, bgcolor = color.new(#0B1E3B, 0), frame_color = color.new(#38b6ff, 30), frame_width = 1, border_color = color.new(#2E5C8A, 60), border_width = 1)
    int liveN = 0
    int bullN = 0
    int bearN = 0
    int uniN = 0
    float nearAbove = na
    float nearBelow = na
    int mB = array.size(brks)
    if mB > 0
        for i = 0 to mB - 1
            Breaker b = array.get(brks, i)
            if b.valid
                liveN += 1
                if b.bull
                    bullN += 1
                else
                    bearN += 1
                if b.uni
                    uniN += 1
                if b.bot > close and (na(nearAbove) or b.bot < nearAbove)
                    nearAbove := b.bot
                if b.top < close and (na(nearBelow) or b.top > nearBelow)
                    nearBelow := b.top
    int mitLiveN = 0
    int mitBullN = 0
    int mitBearN = 0
    int mM = array.size(mits)
    if mM > 0
        for i = 0 to mM - 1
            Breaker mb = array.get(mits, i)
            if mb.valid
                mitLiveN += 1
                if mb.bull
                    mitBullN += 1
                else
                    mitBearN += 1
    int obLive = array.size(obs)
    int obBullN = 0
    if obLive > 0
        for i = 0 to obLive - 1
            Breaker ob = array.get(obs, i)
            if ob.bull
                obBullN += 1
    sz = f_dsz()
    color hdr = color.new(#1C3A5E, 0)
    table.cell(dash, 0, 0, "LE Breaker", text_color = #CFE3F5, text_size = sz, bgcolor = hdr, text_halign = text.align_center)
    table.cell(dash, 1, 0, "v1.9.2", text_color = #CFE3F5, text_size = sz, bgcolor = hdr, text_halign = text.align_center)
    table.cell(dash, 0, 1, "Live breakers", text_color = #7FB0D8, text_size = sz, text_halign = text.align_left)
    table.cell(dash, 1, 1, str.tostring(liveN) + "  (" + str.tostring(bullN) + "B / " + str.tostring(bearN) + "S)", text_color = color.white, text_size = sz)

    string bias = "None"
    color biasC = color.new(#555555, 40)
    if liveN > 0
        if na(nearAbove) and not na(nearBelow)
            bias := "Bullish (above zones)"
            biasC := color.new(#1FA85A, 22)
        else if na(nearBelow) and not na(nearAbove)
            bias := "Bearish (below zones)"
            biasC := color.new(#E24B4A, 22)
        else if not na(nearAbove) and not na(nearBelow)
            float distUp = nearAbove - close
            float distDn = close - nearBelow
            if distDn < distUp
                bias := "Bullish lean (near support)"
                biasC := color.new(#1FA85A, 22)
            else if distUp < distDn
                bias := "Bearish lean (near resistance)"
                biasC := color.new(#E24B4A, 22)
            else
                bias := "Balanced"
                biasC := color.new(#555555, 40)
    table.cell(dash, 0, 2, "Bias", text_color = #7FB0D8, text_size = sz, text_halign = text.align_left)
    table.cell(dash, 1, 2, bias, text_color = color.white, text_size = sz, bgcolor = biasC)
    table.cell(dash, 0, 3, "Breaker above", text_color = #7FB0D8, text_size = sz, text_halign = text.align_left)
    table.cell(dash, 1, 3, na(nearAbove) ? "None" : str.tostring(math.round_to_mintick(nearAbove)) + "  (" + str.tostring(math.round(nearAbove - close)) + "p)", text_color = #00bcd4, text_size = sz)
    table.cell(dash, 0, 4, "Breaker below", text_color = #7FB0D8, text_size = sz, text_halign = text.align_left)
    table.cell(dash, 1, 4, na(nearBelow) ? "None" : str.tostring(math.round_to_mintick(nearBelow)) + "  (" + str.tostring(math.round(close - nearBelow)) + "p)", text_color = #ef5350, text_size = sz)
    table.cell(dash, 0, 5, "Live mitigations", text_color = #7FB0D8, text_size = sz, text_halign = text.align_left)
    table.cell(dash, 1, 5, str.tostring(mitLiveN) + "  (" + str.tostring(mitBullN) + "B / " + str.tostring(mitBearN) + "S)", text_color = color.white, text_size = sz)
    table.cell(dash, 0, 6, "Live order blocks", text_color = #7FB0D8, text_size = sz, text_halign = text.align_left)
    table.cell(dash, 1, 6, str.tostring(obLive) + "  (" + str.tostring(obBullN) + "B / " + str.tostring(obLive - obBullN) + "S)", text_color = color.white, text_size = sz)

// =====================================================================
// ALERTS
// =====================================================================
alertcondition(obTestBull, title = "Bull Order Block tested", message = "LE Bull Order Block tested on {{ticker}} {{interval}}")
alertcondition(obTestBear, title = "Bear Order Block tested", message = "LE Bear Order Block tested on {{ticker}} {{interval}}")

// END OF SCRIPT`;
