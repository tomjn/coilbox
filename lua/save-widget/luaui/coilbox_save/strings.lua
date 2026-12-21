-- What the save widget says, one table per locale (issue #6382).
-- coilbox_i18n.lua picks the table, and a key a table lacks reads from `en`.

return {
	en = {
		-- The line the widget writes to the console after it saves. The %s is the
		-- save's name, which stays as it is.
		saved = "Coilbox: game saved as %s.",
	},
	["pt-BR"] = {
		saved = "Coilbox: jogo salvo como %s.",
	},
	nb = {
		saved = "Coilbox: spillet er lagret som %s.",
	},
	sv = {
		saved = "Coilbox: spelet sparades som %s.",
	},
	el = {
		saved = "Coilbox: το παιχνίδι αποθηκεύτηκε ως %s.",
	},
	fr = {
		saved = "Coilbox : partie sauvegardée sous le nom %s.",
	},
	de = {
		saved = "Coilbox: Spiel gespeichert als %s.",
	},
	es = {
		saved = "Coilbox: partida guardada como %s.",
	},
	ja = {
		saved = "Coilbox: ゲームを %s として保存しました。",
	},
	["zh-Hans"] = {
		saved = "Coilbox：游戏已保存为 %s。",
	},
	pl = {
		saved = "Coilbox: gra zapisana jako %s.",
	},
	uk = {
		saved = "Coilbox: гру збережено як %s.",
	},
	nl = {
		saved = "Coilbox: spel opgeslagen als %s.",
	},
	it = {
		saved = "Coilbox: partita salvata come %s.",
	},
}
