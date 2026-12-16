# 源项网格（HaloBox）· 自顶向下专题

> **这份文档只讲一件事：天体物理模型是怎么落到低分辨网格上的——P06 源项网格。**
>
> 它是**专题**（垂直切片：从对外入口一直切到关键量、公式与语句级证据），不是 atlas 的分层文件，因为这一条链上同时出现阶段、子过程、函数与变量，跨层。
>
> - 想按"哪一层归谁、编号是什么"看骨架：**[atlas](atlas/README.md)**（本文每节都标注了对应的 atlas 编号，见 §11 追溯表）。
> - C 端分层的既有权威是 **[CODE_TOPOLOGY.md](CODE_TOPOLOGY.md)**；本文不复制它的分层结论，只把「源项网格」这一条竖着切开。
> - 逐档回溯累加那一支（X 射线源箱 P07）与电离判据（电离盒 P09）各自另有文档/章节，本文只写到把网格交出去为止。
>
> 行号仅用于快速定位（随代码改动会失效）；**函数名 + 文件名才是稳定标识**。

## 0. 三十秒版

源项网格 = **把"星系怎么发光"这套天体物理规则，按格点算成一批源场**：电离光子发射率、恒星形成率、X 射线发光。它同时是**主链上唯一一处把上一轮的辐射背景回喂进来**的源项步骤。

```
参数  AstroParams ─┐
      AstroOptions ─┼─▶ set_scaling_constants(z) ──▶ ScalingConstants（标度关系只认这一批）
      MatterOptions ┘

      InitialConditions ──▶ δ、v_1LPT / v_2LPT、vcb（搬晕与条件积分的坐标/速度来源）
数据  HaloCatalog ────────▶ halo_mass、halo_coords（拉格朗日坐标）、star/sfr/xray_rng
      TsBox（上一轮）─────▶ J_21_LW
      IonizedBox（上一轮）▶ ionisation_rate_G12、z_reion
                              │
   ┌──────────────────────────┘
   ▼
① 门槛：M_min（原子冷却线 / M_TURN / M_MIN_INTEGRAL）、M_max（看 SOURCE_MODEL）、
        M_cell、σ_cell
   ▼
② 逐格点转折质量（这就是上一轮反馈的落点）
        M_turn_m = lyman_werner_threshold(z, J_21, v_cb)
        M_turn_r = reionization_feedback(z, Γ_12, z_reion)
        M_turn_a = max(M_turn_a_nofb, M_turn_r, M_TURN)
        M_turn_m = max(M_turn_m,      M_turn_r, M_TURN)   ──▶ mturn_a_grid / mturn_m_grid
   ▼
③ 路 A 离散晕（SOURCE_MODEL > 2）：搬晕（v_1LPT/2LPT × 增长因子之差）
        → 逐晕抽属性（M_* → SFR → Z → L_X，含 exp(−M_turn/M) 压制）
        → CIC 铺格
   ▼
④ 路 B 条件积分（M_min < M_max）：逐格点对条件质量函数积分
        （Gauss–Legendre 或插值表）→ 搬到欧拉网格 →（可选）按 UMF 积分重标定均值
   ▼
③ + ④ 写进**同一批**网格（两个并列的 if，不是 if/else）

输出  n_ion、halo_sfr（+mini）、halo_xray、whalo_sfr、
      log10_Mcrit_ACG_ave / MCG_ave（+ 可选四件：halo_mass / halo_stars / halo_stars_mini / count）
```

一句话抓住它的地位：**上游是密度场与晕，下游是电离与自旋温度，而上一轮照过来的 LW 与电离背景，在②这里变成"哪些格子少产星"。**

---

## 1. 顶层：它是什么、产出什么、谁调用

### 1.1 产物定位

| 项 | 内容 |
| :-- | :--- |
| 产物编号 | **P06 源项网格**（atlas [L0](atlas/L0-pipeline.md#p06-源项网格)） |
| 载体结构 | `HaloBox`（Python 类 `wrapper/outputs.py:1006`，字段 `:1012-1023`，构造 `new()` 在 `:1026`；C 结构 `src/_outputstructs_wrapper.h:47`） |
| 直接生产者 | `ComputeHaloBox`（`src/HaloBox.c:563`）——经单场入口 [E4](atlas/L0-pipeline.md#e4-单场直算) |
| 消费方 | P07 X 射线源箱（按 z'' 插值取 `halo_sfr`/`halo_xray`）、P09 电离盒（取 `n_ion`/`whalo_sfr`） |
| 上游 | P02 初始条件、P04 晕目录（离散那一支），**以及上一轮的 P08 自旋温度盒与 P09 电离盒** |
| 特殊性质 | 主链上唯一同时吃"上一轮两个盒"的源项步骤；只在拉格朗日型源网格（`lagrangian_source_grid`）下计算 |

### 1.2 它到底产出了哪些数组

字段由 C 结构定义（`_outputstructs_wrapper.h:47-65`），Python 侧一一对应（`wrapper/outputs.py:1012-1023`），**是否创建取决于开关**（`HaloBox.new()`，`wrapper/outputs.py:1026-1070`）：

| 字段 | 物理含义 | 存在条件 | 下游 |
| :--- | :------- | :------- | :--- |
| `n_ion` | 逐格点电离光子发射率（已乘 f_esc 与 pop2/pop3 的 N_ion） | 总是 | 电离判据、Γ_12 |
| `halo_sfr` | 恒星形成率（原子冷却星系 ACG） | 总是 | X 射线源箱、T_S |
| `halo_sfr_mini` | 恒星形成率（迷你晕 MCG） | `USE_MINI_HALOS` | X 射线源箱、T_S |
| `halo_xray` | X 射线发光 | `USE_TS_FLUCT` | 加热项 |
| `whalo_sfr` | f_esc·N_ion·SFR | `INHOMO_RECO` | Γ_12（非均匀复合） |
| `log10_Mcrit_ACG_ave` / `log10_Mcrit_MCG_ave` | 全盒体积平均的 log10 转折质量 | 总是（无迷你晕时取无反馈常数） | T_S 的频率积分、`mean_fix` |
| `halo_mass`、`halo_stars`、`halo_stars_mini`、`count` | 诊断用 | `EXTRA_HALOBOX_FIELDS` | 后处理 |

### 1.3 谁发起计算

| 场景 | 入口 | 说明 |
| :--- | :--- | :--- |
| 共动盒 / 光锥的逐红移循环 | `drivers/coeval.py:743` `sf.compute_halo_grid(...)` | 循环的第一步；只在 `matter_options.lagrangian_source_grid` 为真时执行（`coeval.py:739`） |
| 单场直算 | `drivers/single_field.py:285` `def compute_halo_grid(...)` | 上面那个调用的落点，带缓存装饰器 |
| 非节点红移 | `drivers/single_field.py:550` `interp_halo_boxes(...)` | **不重算**：X 射线卷积把整段 halo 盒按 z'' 插值取用（`:531-533` 声明插哪些字段） |

### 1.4 调用契约

`HaloBox.compute()`（`wrapper/outputs.py:1105-1122`）只接受四个关键字参数，与 C 入口一一对应：

```python
initial_conditions : InitialConditions   # δ 与速度场
halo_catalog       : HaloCatalog         # 离散晕（可缺省）
previous_spin_temp : TsBox               # 上一轮的 J_21_LW
previous_ionize_box: IonizedBox          # 上一轮的 Γ_12 与 z_reion
```

- `previous_*` **允许为 `None`**：首轮（最高红移那一步）没有上一轮，驱动层用 `getattr(prev_coeval, ...)` 取（`coeval.py:747-748`），拿不到就是 `None`；C 侧只在 `USE_MINI_HALOS` 且 `z < Z_HEAT_MAX` 时才去读它（`HaloBox.c:490`）。
- `halo_catalog` **只在 `has_discrete_halos` 为真时送**（`coeval.py:740-742`）；为假时 C 侧走不到 `:628` 那一路。
- "我到底需要上游哪些数组"由 `get_required_input_arrays`（`wrapper/outputs.py:1072-1101`）逐盒子声明，是缓存/落盘裁剪的依据（见 §3）。

### 1.5 时序：谁在谁之前

`coeval.py:724` 的循环自高红移向低红移推进，每一步的顺序是：源项网格（本产物）→ X 射线源箱（`:756`，吃 `[*hbox_arr, this_halobox]`）→ 自旋温度 → 电离盒 → 亮温盒。于是"上一轮"在物理时间上是**更早**（更高红移）的那一步（§8）。

### 1.6 在 atlas 里的编号对应

| atlas 层 | 条目 |
| :------- | :--- |
| L1 阶段 | [S12 天体物理源](atlas/L1-stages.md#s12-天体物理源) |
| L2 子过程 | [S12.1 星系标度关系与散射](atlas/L2-subprocesses.md#s121-星系标度关系与散射)、[S12.2 源项网格化](atlas/L2-subprocesses.md#s122-源项网格化) |
| L3 计算单元 | [S12.2.1 ComputeHaloBox](atlas/L3-units.md#s1221-computehalobox)、[S12.2.2 sum_halos_onto_grid](atlas/L3-units.md#s1222-sum_halos_onto_grid)、[S12.2.3 set_fixed_grids](atlas/L3-units.md#s1223-set_fixed_grids) |
| L0 产物 | [P06 源项网格](atlas/L0-pipeline.md#p06-源项网格) |

---

## 2. 接受的参数

### 2.1 参数是怎么进来的：先烘成一批标度常数

天体物理参数不直接参与计算，先被 `set_scaling_constants` 烘成一批随红移演化过的常数（`HaloBox.c:604`）：

```c
set_scaling_constants(redshift, &hbox_consts, true);
```

落到 `ScalingConstants`（`src/scaling_relations.h:17-46`），后面每条标度关系只认这一批数：

| 常数 | 来源参数 | 用在哪 |
| :--- | :------- | :----- |
| `fstar_10 / alpha_star / sigma_star` | `F_STAR10`、`ALPHA_STAR`、`SIGMA_STAR_LN` | 原子冷却星系的 M_* |
| `fstar_7 / alpha_star_mini` | `F_STAR7_MINI`、`ALPHA_STAR_MINI`（PowerLaw）/ 拟合多项式 | 迷你晕的 M_* |
| `t_star` | `t_STAR` | SFR = M_*/t_* |
| `l_x` | `L_X`（<0 时按 `L_X_RAY_SPEC` 取红外模型） | X 射线发光 |
| `fesc_10 / alpha_esc / fesc_7` | `F_ESC10`、`ALPHA_ESC`、`F_ESC7_MINI` | 逃逸分数 |
| `pop2_ion / pop3_ion` | 由 `NU_X_THRESH` 等谱参数积分出的单位恒星质量光子数 | `n_ion`、`whalo_sfr` |
| `vcb_norel` | `FIX_VCB_AVG` 时用 | LW 门槛里的相对速度 |
| `mturn_a_nofb / mturn_m_nofb` | `M_TURN` 与分子冷却拟合 | 转折质量的"无反馈下界" |

### 2.2 开关：决定了走哪条路、算哪些场

| 开关 | 位置 | 作用 |
| :--- | :--- | :---- |
| `MatterOptions.SOURCE_MODEL` | `HaloBox.c:628`、`:633-640` | `> 2` 才走离散晕那一支；`= 3` 条件积分上限取一个体元质量，`= 4` 取 `SAMPLER_MIN_MASS`，其余取 `M_MAX_INTEGRAL` |
| `MatterOptions.LAGRANGIAN_SOURCE_GRID` | `coeval.py:739` | 为假时整步不执行 |
| `MatterOptions.HAS_DISCRETE_HALOS` | `coeval.py:740`、`:628` | 是否送 `HaloCatalog` |
| `MatterOptions.PERTURB_ON_HIGH_RES` | `HaloBox.c:325`、`:526-535` | 密度/速度场用高分辨还是低分辨 |
| `MatterOptions.PERTURB_ALGORITHM` | `outputs.py:1095-1096` | `2LPT` 时额外要 `*_2LPT` 场 |
| `AstroOptions.USE_MINI_HALOS` | `HaloBox.c:469`、`:270`、`:135` | 要不要迷你晕那一支（也是"算不算逐格点转折质量"的总闸） |
| `AstroOptions.USE_TS_FLUCT` | `HaloBox.c:278`、`:172`、`:223` | 算不算 `halo_xray`（继而影响 `mean_fix`） |
| `AstroOptions.INHOMO_RECO` | `HaloBox.c:179`、`:226` | 算不算 `whalo_sfr` |
| `AstroOptions.USE_RELATIVE_VELOCITIES` | `outputs.py:1098` | 要不要 `lowres_vcb` |
| `AstroOptions.FIX_VCB_AVG` | `HaloBox.c:485-487` | `v_cb` 用格点值还是盒均值 `vcb_norel` |
| `AstroOptions.HALO_SCALING_RELATIONS_MEDIAN` | `HaloBox.c:305` | 标度关系取"中位数"形式：`mimic_scatter_in_consts(consts)` |
| `AstroOptions.INTEGRATION_METHOD_ATOMIC / _MINI` | `get_cell_integrals` 里选择 | 条件积分走 Gauss–Legendre 还是其他求积 |
| `MatterOptions.USE_INTERPOLATION_TABLES` | `HaloBox.c:391-413` | `> 1` 时预建 Nion/SFRD/Xray 插值表，否则逐点求积 |
| `ScalingConstants.fix_mean` | `HaloBox.c:432` | 是否按 UMF 积分重标定盒均值 |

### 2.3 网格与质量尺度

| 量 | 语句 | 位置 |
| :--- | :--- | :--- |
| 拉格朗日格点质量（高分辨） | `M_cell = RHOcrit * cosmo_params_global->OMm * VOLUME / TOT_NUM_PIXELS;` | `HaloBox.c:337` |
| 低分辨（源网格）格点质量 | `M_cell = RHOcrit * cosmo_params_global->OMm * VOLUME / HII_TOT_NUM_PIXELS;` | `HaloBox.c:350` |
| 格点上的密度涨落方差 | `consts->sigma_cell = sigma_z0(M_cell);` | `HaloBox.c:45` |
| σ(M) 插值表 | `init_ps();` … `initialiseSigmaMInterpTable(M_min / 2, M_MAX_INTEGRAL);` | `HaloBox.c:611-614` |

---

## 3. 接受的数据

"我到底需要上游哪些数组"由 Python 侧逐盒子声明（`wrapper/outputs.py:1072-1101`），与 C 侧读取点一一对应：

| 上游盒子 | 声明需要的字段 | 条件 | C 侧读取点 |
| :--- | :--- | :--- | :--- |
| `InitialConditions` | `lowres_density`、`lowres_vx/vy/vz`（或 `hires_*`） | `PERTURB_ON_HIGH_RES` 决定高/低分辨 | `HaloBox.c:325`（密度）、`:526-535`（速度指针） |
| | `*_2LPT` | `PERTURB_ALGORITHM == "2LPT"` | `map_mass.c:366-372`、`:403` |
| | `lowres_vcb` | `USE_RELATIVE_VELOCITIES` | `HaloBox.c:487` |
| `HaloCatalog` | `halo_coords`、`halo_masses`、`star_rng`、`sfr_rng`、`xray_rng` | `HAS_DISCRETE_HALOS` | `map_mass.c:396-420` |
| `TsBox` | `J_21_LW` | `USE_MINI_HALOS` | `HaloBox.c:491` |
| `IonizedBox` | `ionisation_rate_G12`、`z_reion` | 无条件声明（C 侧另有闸门，见 §8） | `HaloBox.c:492-493` |

**物理上三样东西进来了**：（a）**坐标与速度**——把拉格朗日量搬到 z 的实空间；（b）**离散晕**——质量、初始（拉格朗日）坐标、以及三路**相关**随机数（同一朵晕的 M_*/SFR/L_X 要共用同一个噪声实例，见 §6.2）；（c）**上一轮的辐射背景**——LW 背景与电离历史（§8）。

---

## 4. 门槛：谁算星、谁不算

| 量 | 定义 | 位置 |
| :--- | :--- | :--- |
| `M_min` | `minimum_source_mass(redshift, false)`：开迷你晕时 `M_MIN_INTEGRAL`；否则 `M_TURN`（`M_MIN_in_Mass`）；再否则 `TtoM(z, Tvir_MIN)` 的原子冷却质量 | `HaloBox.c:608`；定义 `hmf.c:1260-1280` |
| `M_max`（条件积分上限） | `SOURCE_MODEL == 4` → `SAMPLER_MIN_MASS`；`== 3` → `RtoM(L_FACTOR·BOX_LEN/DIM)`（一个体元质量）；其余 → `M_MAX_INTEGRAL` | `HaloBox.c:633-640` |
| 逐格点转折质量 | `M_turn_a / M_turn_m`（反馈，§8） | `HaloBox.c:464-516` |

---

## 5. 算法总流程

### 5.1 主函数骨架

`ComputeHaloBox`（`HaloBox.c:563` → `:662`）按下面这个顺序走，**每一步都是为后面两步备料**：

```
563  ComputeHaloBox(z, ini_boxes, halos, previous_spin_temp, previous_ionize_box, grids)
604     set_scaling_constants(z, &hbox_consts, true)        # 参数 → 标度常数
608     M_min = minimum_source_mass(z, false)               # 质量门槛
611     init_ps()                                           # 功率谱（σ(M) 用）
614     initialiseSigmaMInterpTable(M_min/2, M_MAX_INTEGRAL)# σ(M) 插值表
619-622 分配 mturn_a_grid / mturn_m_grid（USE_MINI_HALOS）
624     get_log10_turnovers(...)                            # ★ 上一轮反馈 → 转折质量网格
628     if (SOURCE_MODEL > 2)  sum_halos_onto_grid(...)     # ★ 路 A 离散晕
633-640 定 M_max_integral（看 SOURCE_MODEL）
641     if (M_min < M_max_integral) set_fixed_grids(...)    # ★ 路 B 条件积分
626-627 grids->log10_Mcrit_ACG_ave / _MCG_ave = mturn_averages[*]
        随后：盒均值统计（get_halobox_averages，:163）
```

### 5.2 数据流

两条路都要经历**"拉格朗日 → 欧拉"这一步**，只是搬的对象不同（离散晕 / 整格场）：

```
路 A（离散晕，SOURCE_MODEL > 2）
  HaloCatalog（初始坐标 + 三路 rng）──┐
  InitialConditions 的 v_1LPT/2LPT ──┼─▶ 位移 ×(D(z) − D(z_init)) ─▶ 实空间位置
                                     │
                                     ├─▶ 按所在格的 M_turn 抽属性
                                     │     M_* → SFR → Z → L_X，f_esc
                                     └─▶ CIC 分摊到相邻 8 格 ─────────┐
                                                                      │
路 B（条件积分，M_min < M_max）                                        │
  每个拉格朗日格点的 δ ──▶ 条件质量函数积分（表 / Gauss–Legendre）     │
      ∫ [M_min, M_max] 得 N_ion、SFRD、X 射线发光                      │
      ──▶ move_grid_galprops（同样按速度场搬到欧拉网格）──────────────▶│
      ──▶（可选）按 UMF 积分重标定盒均值                               │
                                                                      ▼
                                                    同一批 HaloBox 网格（累加）
```

---

## 6. 逐步代码解析

### 6.1 转折质量网格：上一轮反馈的落点

`get_log10_turnovers`（`HaloBox.c:464` → `:516`）就是 §8 那条反馈的全部实现，这里只记它做了什么：

| 步骤 | 内容 | 位置 |
| :--- | :--- | :--- |
| 总闸 | `if (!astro_options_global->USE_MINI_HALOS) { return; }` | `:469` |
| 无反馈下界 | `M_turn_a = consts->mturn_a_nofb; M_turn_m = consts->mturn_m_nofb;` | `:467-468` |
| 相对速度 | `FIX_VCB_AVG` 为假时 `curr_vcb = ini_boxes->lowres_vcb[i];` | `:485-487` |
| 时间闸 | `if (consts->redshift < Z_HEAT_MAX) {` | `:490` |
| 读上一轮 | `J21_val`、`Gamma12_val`、`zre_val` | `:491-493` |
| LW 门槛 | `M_turn_m = lyman_werner_threshold(z, J21_val, curr_vcb);` | `:495` |
| 再电离门槛 | `M_turn_r = reionization_feedback(z, Gamma12_val, zre_val);` | `:496` |
| 取大 | `M_turn_a = fmax(M_turn_a, fmax(M_turn_r, M_TURN));`（m 同理） | `:497-498` |
| 落网格 | `mturn_a_grid[i] = log10(M_turn_a);`（m 同理） | `:500-505` |
| 盒平均 | 对 log10 做体积平均 → `log10_Mcrit_*_ave` | `:512-515` |

### 6.2 路 A：离散晕（铺格支）

**① 搬运**（`map_mass.c:350` → `:445`）。先把初始坐标当拉格朗日坐标，用速度场乘**增长因子之差**推到 z 的实空间：

```c
consts->redshift, pos, ini_boxes, &properties);
  ...
pos[axis] += vel_pointers[axis][vel_index] * velocity_displacement_factor;
pos[axis] -= vel_pointers_2LPT[axis][vel_index] * displacement_factor_2LPT;
```

- `velocity_displacement_factor = growth_factor - init_growth_factor;`（`map_mass.c:370`）
- `displacement_factor_2LPT = -(3.0/7.0) * growth_factor * growth_factor;`（`:363`，代码注明"2LPT eq. D8"）
- 注意：CIC 的 8 个邻格下标在落格时按周期绕回（`map_mass.c:35-36` 的 `wrap_coord`，声明见 `indexing.h:76`），晕心跨盒因此摊到盒子另一侧。

**② 抽属性**（`set_halo_properties`，`HaloBox.c:62` → `:101`）：

| 量 | 公式（代码里的样子） | 位置 |
| :--- | :--- | :--- |
| M_*（ACG） | `f_10 * fstar_mean * exp(-mturn_acg / halo_mass + star_rng*sigma_star - stoc_adjustment_term)` | `scaling_relations.c:342-343` |
| M_*（MCG） | 上式再乘 `exp(-mturn_mcg/halo_mass - halo_mass/acg_thresh + ...)` | `scaling_relations.c:355` |
| SFR | 由 M_* 与 `t_star` 得到，含第二路随机数 | `HaloBox.c:73` `get_halo_sfr(...)` |
| 金属丰度 → L_X | `get_halo_metallicity(...)` → `get_halo_xray(sfr, sfr_mini, metallicity, input_rng[2], ...)` | `HaloBox.c:78-80` |
| f_esc | `fmin(consts->fesc_10 * pow(halo_mass/1e10, consts->alpha_esc), 1)`（mini 版用 `fesc_7`、`1e7`） | `HaloBox.c:84-86` |
| Ṅ_ion | `stellar_mass*pop2_ion*fesc + stellar_mass_mini*pop3_ion*fesc_mini` | `HaloBox.c:88-89` |
| f_esc·N_ion·SFR | `sfr*pop2_ion*fesc + sfr_mini*pop3_ion*fesc_mini` | `HaloBox.c:90` |

**③ CIC 铺格**（`map_mass.c:423-441`）：把上述量按 8 邻格权重分进 `halo_sfr`、`n_ion`、`halo_xray`、`halo_sfr_mini`、`whalo_sfr`；诊断量（`halo_mass`、`halo_stars*`、`count`）同期累加。**M_turn 是"晕心所在格"读出来的**（`:414-415`，`cic_read_float(mturn_a_grid, pos, out_dim)`），所以反馈的空间分辨率就是源网格的分辨率。

### 6.3 路 B：条件积分（E-INTEGRAL 支）

`set_fixed_grids`（`HaloBox.c:296` → `:435`）在**每个拉格朗日格点**上对条件质量函数积分，补上"没有被离散采样的那一截"或"整段"（取决于 `SOURCE_MODEL`）：

| 步骤 | 内容 | 位置 |
| :--- | :--- | :--- |
| 密度来源 | `PERTURB_ON_HIGH_RES` 决定 `hires_density` 还是 `lowres_density` | `:325` |
| 格点质量 | `M_cell`（同 §2.3） | `:337` / `:350` |
| 积分常数 | `set_integral_constants(&integral_cond, z, M_min, M_max, M_cell);` | `:354` |
| 中位数修正 | `mimic_scatter_in_consts(consts)` | `:305-306` |
| 逐格点积分 | `get_cell_integrals(...)` | `:244` → 主循环调用 |
| 被积的量 | `EvaluateNion_Conditional`、`EvaluateSFRD_Conditional[_MINI]`、`EvaluateXray_Conditional` | `:263`、`:266`、`:272`、`:280` |
| 表/求积 | `USE_INTERPOLATION_TABLES > 1` 时预建 Nion 样条、SFRD 表、Xray 表（表上下限由本盒 δ 与 M_turn 极值定） | `:391-413`、`:313-316` |
| 搬到欧拉网格 | `move_grid_galprops(...)` | `:415` |
| 均值重标定 | `if (ev_consts->fix_mean) mean_fix_grids(M_min, M_max, grids, ev_consts);` | `:432` |

`mean_fix_grids`（`:206-241`）做的事：用**无条件质量函数**（UMF）的积分（`get_uhmf_averages`：`:130` `Fcoll_General`、`:133` `Nion_General`、`:137` `Nion_General_MINI`、`:143` `Xray_General`）算出"盒均值应该等于多少"，再把条件积分这一支的格点值整体乘上比值（`:218-219`）：

```c
grids->halo_sfr[idx] *= averages_global.halo_sfr / averages_hbox.halo_sfr;
grids->n_ion[idx]    *= averages_global.n_ion    / averages_hbox.n_ion;
```

**它只改整体幅值，不改空间形状**——因为条件积分在有限大小的拉格朗日格点上只是近似（格点内部的亚格点结构被抹平了）。

### 6.4 两路怎么接起来

`:628` 与 `:641` 是**两个并列的 `if`，不是 `if/else`**，两条路写的是同一批网格：

| `SOURCE_MODEL` | 路 A（离散晕） | 路 B（条件积分）的区间 |
| :--- | :--- | :--- |
| `1` / `2` | 不走 | `[M_min, M_MAX_INTEGRAL]`（整段由积分给） |
| `3` | 走 | `[M_min, 一个体元质量]`：把**小于一个体元**的那截补进来 |
| `4` | 走 | `[M_min, SAMPLER_MIN_MASS]`：把**低于采样下限**的那截补进来 |

物理含义：离散采样只覆盖有晕的那一头；条件积分负责"格点里那些没被采样到的小晕"，两者相加才是不重不漏的总源。

---

## 7. 关键量与参数怎么影响结果

| 量 | 怎么进到结果里 | 位置 |
| :--- | :--- | :--- |
| `F_STAR10`、`ALPHA_STAR` | M_* ∝ `f_10·(M/10¹⁰)^α_*`，`n_ion`、`halo_sfr` 随之线性变化 | `scaling_relations.c:342-343` |
| `t_STAR` | SFR = M_*/t_*，只改"恒星形成的时间尺度"这一档 | `HaloBox.c:73` |
| `F_ESC10`、`ALPHA_ESC` | 线性进 `n_ion` 与 `whalo_sfr`；**不进 X 射线** | `HaloBox.c:84-90` |
| `USE_MINI_HALOS` | 多一支 `pop3_ion`（单位恒星质量的光子数高一个量级）与 `M_turn_m` 这条抑制通道 | `HaloBox.c:270-280`、`:135` |
| `M_TURN` | 转折质量的无反馈下界；抬高它等于整体掐掉低质量端 | `HaloBox.c:497-498` |
| `L_X`（→ `l_x`） | 线性进 `halo_xray` | `HaloBox.c:80` |
| `SIGMA_STAR_LN` | 晕间散度（由三路**相关**随机数承载） | `map_mass.c:417-419` |
| `HALO_SCALING_RELATIONS_MEDIAN` | 标度关系取中位数形式（对"盒均值"与"逐格值"的关系有系统性差别） | `HaloBox.c:305-306` |
| `SOURCE_MODEL` | 决定离散晕负责到哪、条件积分补哪一段（§6.4） | `:628`、`:633-640` |
| `HII_DIM`、`BOX_LEN` | 定 `M_cell` 与 `σ_cell`；`SOURCE_MODEL = 3` 时还直接定积分上限 | `:337`、`:350`、`:636` |
| `Z_HEAT_MAX` | 反馈的时间起点（之上没有 LW/再电离反馈） | `HaloBox.c:490` |
| `fix_mean` | 只改条件积分支的**整体幅值**，不改空间形状 | `HaloBox.c:432`、`:218-219` |

---

## 8. 上一轮的反馈怎么作用

### 8.1 谁进来、什么时候进来

| 进来的量 | 来自 | 读它的语句 |
| :--- | :--- | :--- |
| `J_21_LW` | 上一轮的 **P08 自旋温度盒** | `HaloBox.c:491` `J21_val = previous_spin_temp->J_21_LW[i];` |
| `ionisation_rate_G12` | 上一轮的 **P09 电离盒** | `:492` `Gamma12_val = previous_ionize_box->ionisation_rate_G12[i];` |
| `z_reion` | 同上的再电离红移场 | `:493` `zre_val = previous_ionize_box->z_reion[i];` |

驱动层把 **前一步（prev_coeval）** 的这两个盒子递进来（`coeval.py:747-748`）。红移序列自高向低推进（`coeval.py:708`、`:724`），所以"上一轮"在物理时间上是**更早**、红移**更高**的那一步；第一轮没有上一轮，Python 侧用 `getattr(prev_coeval, ...)` 取不到就是 `None`（`coeval.py:747`）。

### 8.2 两道闸

1. **总闸**：`if (!astro_options_global->USE_MINI_HALOS) { return; }`（`HaloBox.c:469`）——不开迷你晕就不算逐格点 mturn，全程用 `mturn_*_nofb` 常数。
2. **时间闸**：`if (consts->redshift < Z_HEAT_MAX)`（`:490`）——加热起点以上的红移，反馈一律置零。

### 8.3 反馈怎么变成门槛

| 物理机制 | 语句 | 位置 |
| :--- | :--- | :--- |
| LW 背景解离 H₂、气体冷不下来 → 转折质量抬高 | `M_turn_m = lyman_werner_threshold(z, J21_val, curr_vcb);` | `:495` |
| 被电离过的地方气体升温、Jeans 质量抬高 → 转折质量抬高 | `M_turn_r = reionization_feedback(z, Gamma12_val, zre_val);` | `:496` |
| 取大（原子冷却星系 / 迷你晕各自） | `M_turn_a = fmax(M_turn_a, fmax(M_turn_r, M_TURN));`<br>`M_turn_m = fmax(M_turn_m, fmax(M_turn_r, M_TURN));` | `:497-498` |
| 相对速度（同属 LW 那一支的输入） | `FIX_VCB_AVG` 为假时取格点 `lowres_vcb`，为真时取盒均值 `vcb_norel` | `:485-487` |

写成 `mturn_a_grid` / `mturn_m_grid`（**存的是 log10**，`:500-505`），并给出全盒平均 `log10_Mcrit_*_ave`。

### 8.4 门槛又去哪

| 去向 | 语句 | 位置 |
| :--- | :--- | :--- |
| 路 A：逐晕的指数压制 | 按晕心所在格读出 `M_turn_a/M_turn_m` → `set_halo_properties` → `exp(-mturn_acg/halo_mass)` | `map_mass.c:414-415`、`:422`；`scaling_relations.c:343` |
| 路 B：积分下限与表的上下限 | `get_cell_integrals(dens, l10_mturn_a, l10_mturn_m, ...)`；建表用本盒 δ 与 M_turn 的极值 | `HaloBox.c:300`、`:313-316` |
| 盒平均 → 下游 | `grids->log10_Mcrit_ACG_ave/MCG_ave`（T_S 的频率积分、`mean_fix` 用它） | `:626-627`；`:209-210` |

净效果是一条**空间调制**：被 LW 照过、被电离过的格子这一轮少产星——负反馈。

### 8.5 时间结构：显式一步延迟

反馈来自**上一轮**的结果，同一红移步内不与辐射场自洽迭代：`HaloBox`（这一步）用上一轮的 `TsBox`/`IonizedBox`，算完才更新自旋温度与电离盒（循环顺序见 §1.5）。配合 `Z_HEAT_MAX` 那道闸，反馈在时间上从加热起点开始逐步积累，而不是一步到位。

---

## 9. 边界与坑

| 现象 | 说明 | 证据 |
| :--- | :--- | :--- |
| **UMF 均值盒本身有疑问** | 代码自陈：`// WARNING: THESE AVERAGE BOXES ARE WRONG, CHECK THEM`——即 `mean_fix` 用的"期望均值"是可商量的 | `HaloBox.c:104` |
| **SFRD 表不含再电离反馈** | 代码自陈：`// TODO: SFRD tables still assume no reion feedback … doesn't affect the histories (only used in Ts) it makes outputs wrong for post-processing`——不影响历史，只影响后处理输出 | `HaloBox.c:267-268` |
| 盒平均取的是 log10 的体积平均 | 既不是"平均质量再取 log"，也不是 M_turn 影响的完美表示，代码注明是折中 | `HaloBox.c:507-511`、`:512-515` |
| 反馈的空间分辨率 = 源网格分辨率 | M_turn 是格点量，晕心那只按 CIC 读出，亚格点结构不参与反馈 | `map_mass.c:414-415` |
| 首轮没有上一轮 | `previous_*` 为 `None`，靠 §8.2 两道闸保证不读 | `coeval.py:747`；`HaloBox.c:469`、`:490` |
| 周期边界 | 晕心跨盒时，CIC 的邻格下标按周期绕回 | `map_mass.c:35-36`（`wrap_coord`，声明 `indexing.h:76`） |
| **`PerturbedHaloCatalog` 这条路在正式跑里不走** | 另有入口 `ComputePerturbedHaloCatalog`（`PerturbedHaloCatalog.c:25`）做"搬运 + 属性换算"，但 Python 驱动不调它（本仓零调用，上游 v4.1.1 仅在测试中调用）；现在搬运在 `map_mass.c` 里做，属性换算在 `HaloBox.c:62`/`:792` 的 `convert_halo_props` 里——后者唯一的调用者是前者 | `PerturbedHaloCatalog.c:25`、`:137`；`HaloBox.c:792`；`single_field.py:209` |
| 两条路不重复计 | 区间互斥（`3`/`4`）或只有积分（`1`/`2`），见 §6.4 | `:628`、`:641-642` |

---

## 10. 语句级证据

以下每条都是可以直接检索到的语句（行号仅定位，函数/文件名才是稳定标识）。

### 10.1 入口与调用契约

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| C 入口 | `int ComputeHaloBox(double redshift, InitialConditions *ini_boxes, HaloCatalog *halos, TsBox *previous_spin_temp, IonizedBox *previous_ionize_box, HaloBox *grids)` | `HaloBox.c:563` |
| Python 钩子 | `_c_compute_function = lib.ComputeHaloBox` | `outputs.py:1010` |
| 四个输入 | `initial_conditions: InitialConditions` / `halo_catalog: HaloCatalog` / `previous_spin_temp: TsBox` / `previous_ionize_box: IonizedBox` | `outputs.py:1108-1111` |
| 传参顺序 | `self._compute(allow_already_computed, self.redshift, initial_conditions, halo_catalog, previous_spin_temp, previous_ionize_box)` | `outputs.py:1115-1121` |
| 只在拉格朗日源网格下算 | `if inputs.matter_options.lagrangian_source_grid:` | `coeval.py:739` |
| 离散晕有条件送 | `if inputs.matter_options.has_discrete_halos: this_halofield = halofield_list[iz]` | `coeval.py:740-742` |
| 循环第一步 | `sf.compute_halo_grid(...)` | `coeval.py:743` |
| 上一轮 = prev_coeval | `previous_ionize_box=getattr(prev_coeval, "ionized_box", None), previous_spin_temp=getattr(prev_coeval, "ts_box", None),` | `coeval.py:747-748` |
| 红移自高向低 | `# Iterate through redshift from top to bottom` | `coeval.py:708` |
| 非节点红移不重算 | `interp_halo_boxes(...)` | `single_field.py:550` |

### 10.2 参数与开关

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| 参数先烘常数 | `set_scaling_constants(redshift, &hbox_consts, true);` | `HaloBox.c:604` |
| 常数容器 | `typedef struct ScalingConstants { … }` | `scaling_relations.h:12-52` |
| 迷你晕总闸 | `if (!astro_options_global->USE_MINI_HALOS) { return; }` | `HaloBox.c:469` |
| 反馈时间闸 | `if (consts->redshift < simulation_options_global->Z_HEAT_MAX) {` | `HaloBox.c:490` |
| 中位数形式 | `if (astro_options_global->HALO_SCALING_RELATIONS_MEDIAN) { … mimic_scatter_in_consts(consts) … }` | `HaloBox.c:305-306` |
| 表/求积选择 | `if (matter_options_global->USE_INTERPOLATION_TABLES > 1) {` | `HaloBox.c:391` |
| 均值重标定开关 | `if (ev_consts->fix_mean) mean_fix_grids(M_min, M_max, grids, ev_consts);` | `HaloBox.c:432` |
| 相对速度来源 | `if (!astro_options_global->FIX_VCB_AVG && …) { … curr_vcb = ini_boxes->lowres_vcb[i]; … }` | `HaloBox.c:485-487` |

### 10.3 数据需求

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| 逐盒子声明需求 | `def get_required_input_arrays(self, input_box: OutputStruct) -> list[str]:` | `outputs.py:1072` |
| 晕目录那一组 | `"halo_coords", "halo_masses", "star_rng", "sfr_rng", "xray_rng"` | `outputs.py:1078-1082` |
| 自旋温度盒 | `required += ["J_21_LW"]`（`USE_MINI_HALOS`） | `outputs.py:1086` |
| 电离盒 | `required += ["ionisation_rate_G12", "z_reion"]` | `outputs.py:1088` |
| 初始条件 | `"lowres_density", "lowres_vx", "lowres_vy", "lowres_vz"`（或 `hires_*`） | `outputs.py:1090-1093` |
| 2LPT 场 | `required += [f"{k}_2LPT" for k in required if "_v" in k]` | `outputs.py:1096` |
| 读上一轮三量 | `J21_val = previous_spin_temp->J_21_LW[i];` / `Gamma12_val = previous_ionize_box->ionisation_rate_G12[i];` / `zre_val = previous_ionize_box->z_reion[i];` | `HaloBox.c:491-493` |

### 10.4 门槛与尺度

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| M_min | `double M_min = minimum_source_mass(redshift, false);` | `HaloBox.c:608` |
| M_min 三选一 | `Mmin = M_MIN_INTEGRAL;` / `Mmin = astro_params_global->M_TURN;` / `Mmin = TtoM(redshift, t_vir_min, mu_factor);` | `hmf.c:1269`、`:1273`、`:1278` |
| M_max | `M_max_integral = simulation_options_global->SAMPLER_MIN_MASS;` / `M_max_integral = RtoM(physconst.l_factor * … BOX_LEN / DIM);` / `M_max_integral = M_MAX_INTEGRAL;` | `HaloBox.c:634`、`:636`、`:639` |
| 格点质量 | `M_cell = RHOcrit * cosmo_params_global->OMm * VOLUME / HII_TOT_NUM_PIXELS;` | `HaloBox.c:350` |
| 格点方差 | `consts->sigma_cell = sigma_z0(M_cell);` | `HaloBox.c:45` |
| σ 表 | `init_ps();` … `initialiseSigmaMInterpTable(M_min / 2, M_MAX_INTEGRAL);` | `HaloBox.c:611`、`:614` |

### 10.5 路 A（离散晕）

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| 调用 | `if (matter_options_global->SOURCE_MODEL > 2) { sum_halos_onto_grid(...) }` | `HaloBox.c:628-629` |
| 位移因子 | `double velocity_displacement_factor = growth_factor - init_growth_factor;` | `map_mass.c:370` |
| 2LPT 因子 | `double displacement_factor_2LPT = -(3.0 / 7.0) * growth_factor * growth_factor;  // 2LPT eq. D8` | `map_mass.c:363` |
| 搬到实空间 | `pos[axis] += vel_pointers[axis][vel_index] * velocity_displacement_factor;` / `pos[axis] -= vel_pointers_2LPT[axis][vel_index] * velocity_displacement_factor_2LPT;` | `map_mass.c:400`、`:403` |
| 按格读 M_turn | `M_turn_a = pow(10, cic_read_float(mturn_a_grid, pos, out_dim)); M_turn_m = pow(10, cic_read_float(mturn_m_grid, pos, out_dim));` | `map_mass.c:414-415` |
| 三路相关随机数 | `halo_rng[0] = halos->star_rng[i]; halo_rng[1] = halos->sfr_rng[i]; halo_rng[2] = halos->xray_rng[i];` | `map_mass.c:417-419` |
| 抽属性 | `set_halo_properties(hmass, M_turn_a, M_turn_m, consts, halo_rng, &properties);` | `map_mass.c:422` |
| CIC 铺格 | `do_cic_interpolation(boxes->halo_sfr, pos, out_dim, properties.halo_sfr);` / `do_cic_interpolation(boxes->n_ion, pos, out_dim, properties.n_ion);` | `map_mass.c:423-424` |
| M_* 的压制项 | `f_sample = f_10 * fstar_mean * exp(-mturn_acg / halo_mass + star_rng * sigma_star - stoc_adjustment_term);` | `scaling_relations.c:343` |
| 迷你晕压制项 | `f_sample_mini *= exp(-mturn_mcg / halo_mass - halo_mass / consts->acg_thresh + …);` | `scaling_relations.c:355` |
| f_esc | `fesc = fmin(consts->fesc_10 * pow(halo_mass / 1e10, consts->alpha_esc), 1);` | `HaloBox.c:84` |
| Ṅ_ion | `n_ion_sample = stellar_mass * consts->pop2_ion * fesc + stellar_mass_mini * consts->pop3_ion * fesc_mini;` | `HaloBox.c:88-89` |
| f_esc·N_ion·SFR | `wsfr_sample = sfr * consts->pop2_ion * fesc + sfr_mini * consts->pop3_ion * fesc_mini;` | `HaloBox.c:90` |

### 10.6 路 B（条件积分）

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| 调用（并列） | `if (M_min < M_max_integral) { set_fixed_grids(M_min, M_max_integral, ini_boxes, mturn_a_grid, mturn_m_grid, &hbox_consts, grids); }` | `HaloBox.c:641-642` |
| 积分常数 | `set_integral_constants(&integral_cond, ev_consts->redshift, M_min, M_max, M_cell);` | `HaloBox.c:354` |
| 逐格点积分 | `properties->n_ion = EvaluateNion_Conditional(dens, l10_mturn_a, growth_z, M_min, M_max, M_cell, sigma_cell, consts, false);` | `HaloBox.c:263` |
| SFRD（ACG / MCG） | `EvaluateSFRD_Conditional(...)` / `EvaluateSFRD_Conditional_MINI(...)` | `HaloBox.c:266`、`:272` |
| X 射线 | `EvaluateXray_Conditional(...)` | `HaloBox.c:280` |
| 建表 | `initialise_Nion_Conditional_spline(...)`、`initialise_SFRD_Conditional_table(...)`、`initialise_Xray_Conditional_table(...)` | `HaloBox.c:391-413` |
| 搬到欧拉网格 | `move_grid_galprops(ev_consts->redshift, dens_pointer, grid_dim, vel_pointers, vel_pointers_2LPT, ...);` | `HaloBox.c:415` |
| 重标定 | `grids->halo_sfr[idx] *= averages_global.halo_sfr / averages_hbox.halo_sfr;` / `grids->n_ion[idx] *= averages_global.n_ion / averages_hbox.n_ion;` | `HaloBox.c:218-219` |
| 期望均值来自 UMF | `mass_intgrl = Fcoll_General(consts->redshift, lnMmin, lnMmax);` / `intgrl_fesc_weighted = Nion_General(...)` / `Nion_General_MINI(...)` / `integral_xray = Xray_General(...)` | `HaloBox.c:130`、`:133`、`:137`、`:143` |

### 10.7 反馈

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| LW 门槛 | `M_turn_m = lyman_werner_threshold(consts->redshift, J21_val, curr_vcb);` | `HaloBox.c:495` |
| 再电离门槛 | `M_turn_r = reionization_feedback(consts->redshift, Gamma12_val, zre_val);` | `HaloBox.c:496` |
| 取大 | `M_turn_a = fmax(M_turn_a, fmax(M_turn_r, astro_params_global->M_TURN));` / `M_turn_m = fmax(M_turn_m, fmax(M_turn_r, astro_params_global->M_TURN));` | `HaloBox.c:497-498` |
| 落网格（log10） | `mturn_a_grid[i] = log10(M_turn_a);` / `mturn_m_grid[i] = log10(M_turn_m);` | `HaloBox.c:500`、`:502` |
| 体积平均 | `log10_mturn_a_avg /= HII_TOT_NUM_PIXELS;` | `HaloBox.c:512-513` |
| 写出盒平均 | `grids->log10_Mcrit_ACG_ave = mturn_averages[0]; grids->log10_Mcrit_MCG_ave = mturn_averages[1];` | `HaloBox.c:626-627` |
| 下游取值 | `double M_turn_a_global = pow(10, grids->log10_Mcrit_ACG_ave);` | `HaloBox.c:209-210` |

### 10.8 输出与边界

| 断言 | 语句 | 位置 |
| :--- | :--- | :--- |
| C 结构 | `typedef struct HaloBox { … }` | `_outputstructs_wrapper.h:47-65` |
| `n_ion` 注释 | `weighted by F_ESC*PopN_ion` | `_outputstructs_wrapper.h:55` |
| `whalo_sfr` 注释 | `SFR weighted by PopN_ion and F_ESC, used for Gamma12` | `_outputstructs_wrapper.h:59` |
| 可选字段 | `#ifdef EXTRA_HALOBOX_FIELDS` 下的 `halo_mass / halo_stars / halo_stars_mini / count` | `_outputstructs_wrapper.h:49-52` |
| 均值盒有疑问 | `// WARNING: THESE AVERAGE BOXES ARE WRONG, CHECK THEM` | `HaloBox.c:104` |
| SFRD 表缺反馈 | `// TODO: SFRD tables still assume no reion feedback, this should be fixed` | `HaloBox.c:267-268` |
| 平均方式的折中 | （`get_log10_turnovers` 内注释：log10 的体积平均与"平均质量再取 log"都不是 M_turn 影响的完美表示） | `HaloBox.c:507-511` |
| 周期边界 | `wrap_coord(ipos, box_dim); wrap_coord(iposp1, box_dim);` | `map_mass.c:35-36`；声明 `indexing.h:76` |
| 未接上的入口 | `int ComputePerturbedHaloCatalog(...)`；其内 `convert_halo_props(...)` | `PerturbedHaloCatalog.c:25`、`:137` |
| 该入口的 Python 侧 | `def perturb_halo_catalog(...)`（单场库入口，正式驱动不调用） | `single_field.py:209` |

---

## 11. 追溯表：本文 ↔ atlas 编号

| atlas 条目 | 本文位置 |
| :--------- | :------- |
| [P06 源项网格](atlas/L0-pipeline.md#p06-源项网格) | §1.1、§1.2 |
| [E4 单场直算](atlas/L0-pipeline.md#e4-单场直算) | §1.3 |
| [S12 天体物理源](atlas/L1-stages.md#s12-天体物理源) | §0、§5 |
| [S12.1 星系标度关系与散射](atlas/L2-subprocesses.md#s121-星系标度关系与散射) | §2.1、§6.2② |
| [S12.2 源项网格化](atlas/L2-subprocesses.md#s122-源项网格化) | §5、§6 |
| [S12.2.1 ComputeHaloBox](atlas/L3-units.md#s1221-computehalobox) | §5.1、§6 |
| [S12.2.2 sum_halos_onto_grid](atlas/L3-units.md#s1222-sum_halos_onto_grid) | §6.2 |
| [S12.2.3 set_fixed_grids](atlas/L3-units.md#s1223-set_fixed_grids) | §6.3 |
| [P07 X 射线源箱](atlas/L0-pipeline.md#p07-x-射线源箱)、[P09 电离盒](atlas/L0-pipeline.md#p09-电离盒) | §1.1、§8（反馈来源） |

返回：[atlas 导览](atlas/README.md) ｜ [atlas 主题索引](atlas/INDEX.md) ｜ [C 端分层权威 CODE_TOPOLOGY.md](CODE_TOPOLOGY.md) ｜ [本文的有向图视图（Graphify）](../../Graphify/README.md)
