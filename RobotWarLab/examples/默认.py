# 默认示例：把 sheet 当作 5×5 嵌套列表顺序扫描，收前 3 个非空零件（好坏不分）
def on_cycle(sheet, dataframe, cycle, collect):
    v = sheet.values
    for r in range(5):
        for c in range(5):
            if len(collect) >= 3:
                return
            if v[r][c] != "":
                collect.append((r + 1, c + 1))
