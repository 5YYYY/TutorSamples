# 优化4：给类型打优先级分（A > L > S > N），map + sort_values 全局排序，
# 从最好的格子开始拿，T 和空格被自然淘汰
def on_cycle(sheet, dataframe, cycle, collect):
    scored = dataframe.assign(分=dataframe["类型"].map({"A": 3, "L": 2, "S": 1, "N": 0.5}))
    scored = scored.dropna().sort_values("分", ascending=False)
    for _, row in scored.iterrows():
        if len(collect) >= 3:
            return
        collect.append((row["行"], row["列"]))
