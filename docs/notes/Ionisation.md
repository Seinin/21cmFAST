# Ionisation：从发射场盒到电离盒的两条路径

本文按代码顺序走一遍再电离的计算链，对比 **欧拉（E-INTEGRAL / ACG、MCG）** 与 **拉格朗日（L-INTEGRAL、DEXM-ESF、CHMF-SAMPLER）** 两条路径。

行号以当前仓库为准（`src/py21cmfast/src/`）。

---

## 0. 总览

```text
                ┌──────────────────────────────────────────────┐
                │  EmissivityFields.c  ComputeEmissivityFields │
                │  建表：nion / sfrd / xray                    │
                │  逐格积分 → CIC → n_ion(x) 场                │
                └───────────────────┬──────────────────────────┘
                                    │
                ┌───────────────────┴──────────────────────────┐
      L 路径     │                                              │  E 路径
  n_ion 是"可加的产额场"                              n_ion 只是一格的值，
  滤波后即"球内光子数"                               "球内光子数"要按 R 重算
                │                                              │
    prepare_box_for_filtering                        每个半径：
      (n_ion → stars_unfiltered)                       filter δ → 查表 → N(R)
                │                                              │
                └───────────────┬──────────────────────────────┘
                                ▼
                 判据：N_ion(R) > (1-x_X)(1+rec)
```

关键分水岭只有一处：**平滑的对象是光子场还是密度场**。

---

## 1. 发射场盒：两条路径在这里就已经分叉

### 1.1 密度自变量不同

```c
// EmissivityFields.c:443-459
if (source_model_uses_eulerian_grids(matter_options_global->SOURCE_MODEL)) {
    vel_pointers[0] = NULL; ... vel_pointers_2LPT[0] = NULL; ...
    dens_pointer = perturbed_field->density;          // 位移 + CIC 堆积后的密度
} else {
    vel_pointers[0] = ini_boxes->lowres_vx; ...
    vel_pointers_2LPT[0] = ini_boxes->lowres_vx_2LPT; ...
    dens_pointer = ini_boxes->lowres_density;         // 位移前的 IC 密度（δ0）
}
```

- **E**：`perturbed_field->density` 由 `PerturbedField.c:107` 的 `move_grid_masses` 产生，即质量元按 2LPT 位移后重新 CIC 堆积的**准非线性**密度。焦散区可以远高于线性值，空洞被拉到接近 −1。
- **L**：`ini_boxes->lowres_density` 是线性场，位移只用来决定产额**落在哪个欧拉格点**，不回头改密度。

### 1.2 建表

```c
// EmissivityFields.c:504-517
if (astro_options_global->USE_TS_FLUCT || ...)
    initialize_sfrd_conditional_tables(ev_consts->redshift, min_density, max_density, M_min,
                                       M_max, M_cell, ev_consts);
if (astro_options_global->USE_TS_FLUCT && astro_options_global->USE_METALLICITY)
    initialize_xray_emissivity_conditional_tables(ev_consts->redshift, ...);
initialize_nion_conditional_tables(ev_consts->redshift, min_density, max_density, M_min,
                                   M_max, M_cell, ev_consts, false);
```

注意三个参数的角色：

| 参数 | 值 | 含义 |
| :--- | :--- | :--- |
| `M_min` | `minimum_source_mass(z)` | 积分下限 |
| `M_max` | `M_max_integral` | 积分上限，**同时是采样段的下界** |
| `M_cell` | 元胞质量 | 条件尺度（conditioning mass） |

`M_max_integral` 随源模型变（`EmissivityFields.c:786-794`）：采样模型取 `SAMPLER_MIN_MASS` / 高分辨格子质量，纯积分模型取常数。它不是一个纯数值参数，而是"积分负责哪一段、采样负责哪一段"的交接点。

**只有 nion 表是无条件建的**；sfrd 要 `USE_TS_FLUCT`，xray 还要 `USE_METALLICITY`。

### 1.3 逐格积分 + 位移

```c
// map_mass.c:286-319（move_integral_emissivities）
dens_index = grid_index_general(i, j, k, dens_dim);
curr_dens = dens_pointer[dens_index];
if (source_model_uses_lagrangian_grids(matter_options_global->SOURCE_MODEL)) {
    curr_dens *= growth_factor;                       // δ0 → δ(z)
    resample_index((int[3]){i, j, k}, dim_ratio_vel, ipos);
    wrap_coord(ipos, vel_dim);
    vel_index = grid_index_general(ipos[0], ipos[1], ipos[2], vel_dim);
    for (axis = 0; axis < 3; axis++) {
        pos[axis] += vel_pointers[axis][vel_index] * velocity_displacement_factor[axis];
        if (PERTURB_ALGORITHM == PERTURB_ALGORITHM_2LPT)
            pos[axis] -= vel_pointers_2LPT[axis][vel_index] * velocity_displacement_factor_2LPT[axis];
        pos[axis] *= dim_ratio_out;
    }
}
get_cell_integrals(curr_dens, M_min, M_max, l10_mturn_acg, l10_mturn_mcg, consts, &properties);

do_cic_interpolation(emissivity_fields->n_ion, pos, out_dim, properties.n_ion * vol_ratio_out);
```

三件事的次序很重要：

1. **密度**：`curr_dens` 在位移之前就确定了，位移后再也没被修改；
2. **位移**：只改 `pos`，即产额落在哪里；
3. **堆积**：`do_cic_interpolation` 把多个体元的产额累加到一个欧拉格点——**这是输出合成，不是积分输入**。

所以 L 路径下，`n_ion(x)` 是"每个质量元用自己的线性密度算出的产额，按 2LPT 位置堆放"的结果。

### 1.4 E 路径的 `n_ion` 是同一套公式

E 路径也走 `move_integral_emissivities`，只是位移那一段被跳过（`vel_pointers` 全为 `NULL`，`lagrangian_source_grids` 为假），密度取 `perturbed_field->density`。

**结论：发射场盒里两条路径算的是同一个函数 $N(\delta)$，差别只在喂进去的 $\delta$。**

---

## 2. 电离盒：分叉点

### 2.1 进 FFT 的东西不同

```c
// IonisationBox.c:1475-1484
prepare_box_for_filtering(perturbed_field->density, grid_struct->deltax_unfiltered,
                          ionbox_constants.photoncons_adjustment_factor, -1., 1e6);
if (ionbox_constants.lagrangian_source_grids) {
    prepare_box_for_filtering(emissivity_fields->n_ion, grid_struct->stars_unfiltered,
                              1., 0., 1e20);
    if (uses_recombination(astro_options_global->RECOMB_MODEL)) {
        prepare_box_for_filtering(emissivity_fields->fesc_weighted_sfrd,
                                  grid_struct->sfr_unfiltered, 1., 0., 1e20);
    }
} else {
    if (astro_options_global->USE_REIONIZATION_PHOTOHEATING_FEEDBACK) {
        dft_r2c_cube(..., grid_struct->log10_mturn_acg_grid_unfiltered);
        for (ct = 0; ct < HII_KSPACE_NUM_PIXELS; ct++)
            grid_struct->log10_mturn_acg_grid_unfiltered[ct] /= (float)HII_TOT_NUM_PIXELS;
    }
    if (astro_options_global->USE_MCGS) { ... }
}
```

| | 进 FFT 的源场 | 进 FFT 的环境场 |
| :--- | :--- | :--- |
| **L** | `n_ion`（EF 已算好的产额场）+ `fesc_weighted_sfrd` | 无（`M_turn` 已含在 `n_ion` 里） |
| **E** | 无 | `deltax` + `log10_mturn_acg` + `log10_mturn_mcg` + `prev_deltax` |

L 只要滤波一张现成的场；E 要滤波"环境的输入"，因为它的判据是环境（$\delta_R$、$M_t(R)$）的函数。

### 2.2 半径循环

```c
// IonisationBox.c:1531-1559
for (R_ct = n_radii; R_ct--;) {
    curr_radius = radii_spec[R_ct];

    if (ionbox_constants.M_min > RtoM(curr_radius.R)) break;   // 球比最小源还小，停止

    copy_filter_transform(grid_struct, &ionbox_constants, curr_radius);   // 全部场滤波到 R

    if (!ionbox_constants.lagrangian_source_grids) {
        setup_integration_tables(grid_struct, &ionbox_constants, curr_radius, need_prev_ion);
    }

    calculate_conditional_nion(box, previous_ionize_box, grid_struct, &ionbox_constants, &curr_radius);
```

**L 只做 `copy_filter_transform`；E 每次还多一步 `setup_integration_tables`。**

那个函数每半径重建一张二维表，且积分上限跟着 R 走：

```c
// IonisationBox.c:748-750
initialize_nion_conditional_tables(consts->redshift, min_density, max_density,
                                   consts->M_min, rspec.M_max_R, rspec.M_max_R, sc_ptr, false);
```

`M_max_R = RtoM(R)` 同时充当**积分上限**和**条件质量**——球里装不下的晕不计入。

### 2.3 取 `n_ion` 的两种方式

```c
// IonisationBox.c:815-866（calculate_conditional_nion）
if (consts->lagrangian_source_grids) {
    nion_conditional_acg = *((float *)fg_struct->stars_filtered + index_f);
    nion_conditional_mcg = 0.;                        // 迷你晕已在晕模型里
    prev_nion_conditional_acg = 0.;
} else {
    curr_dens = *((float *)fg_struct->deltax_filtered + index_f);   // 平滑到 R 的 δ
    log10_mturn_acg = *((float *)fg_struct->log10_mturn_acg_grid_filtered + index_f);
    nion_conditional_acg = evaluate_nion_conditional_acg(
        curr_dens, log10_mturn_acg, consts->growth_factor, consts->M_min,
        rspec->M_max_R, rspec->M_max_R, rspec->sigma_maxmass, sc_ptr, false);
}
```

再往下，两条路分道：

```c
// IonisationBox.c:953-958
} else {
    if (!consts->lagrangian_source_grids) {
        box->nion_conditional_filtered_acg[fc_r_idx * HII_TOT_NUM_PIXELS + index_r] =
            nion_conditional_acg;
    }
    nion_total_acg += nion_conditional_acg;
}
```

- **E**：逐格查表结果存进 `nion_conditional_filtered_acg[R_index]`，每个半径一张；
- **L**：不存（`if (!lagrangian)` 的否定），只累加进盒平均，用于归一化。

这条 `if` 就是"E 需要 34 张场、L 一张也不需要"的代码证据。

### 2.4 判据：两路共用同一行

```c
// IonisationBox.c:1125-1126
if ((curr_nion_acg + curr_nion_mcg >
     (1. - xHII_from_xrays) * (1.0 + rec))) {  // IONIZED!!
```

左边来源不同（`IonisationBox.c:1060-1073`）：

```c
if (consts->lagrangian_source_grids) {
    curr_nion_acg = *((float *)fg_struct->stars_filtered + index_f);
} else {
    curr_nion_acg = box->nion_conditional_filtered_acg[fc_r_idx * HII_TOT_NUM_PIXELS + index_r];
}
curr_nion_acg = mean_fix_term_acg * curr_nion_acg;

if (consts->lagrangian_source_grids) curr_nion_acg *= 1 / (1 + curr_dens);
```

L 还要除以 `(1+curr_dens)`：EF 给的是"光子产生量"，判据要的是"每个氢原子的光子数"，所以本地吸收体密度要补上。E 那边的表内部已经把密度归一化过了。

半径从大到小扫，**第一次越过的 R 就是该格的电离半径**，同时写入 `z_reion` 与 `ionisation_rate_G12`。

---

## 3. 数学表述

### 3.1 记号

| 符号 | 含义 |
| :--- | :--- |
| $\delta_0(\mathbf{x})$ | 线性（初始条件）密度反差，$\sigma$ 在 $z=0$ 归一 |
| $D(z)$ | 线性生长因子，$D(0)=1$ |
| $W_R$ | 球（top-hat）窗，$\int W_R\,\mathrm{d}^3x=1$ |
| $*$ | 卷积：$(W_R * f)(\mathbf{x})=\int f(\mathbf{x}')\,W_R(\mathbf{x}-\mathbf{x}')\,\mathrm{d}^3x'$ |
| $N(\cdot)$ | 条件质量函数积分算子，定义见下 |
| $\mu$ | `mean_fix` 归一化因子 |

两种密度场——**只差“是否位移堆积”，但数值差别很大**：

$$
\delta_{\rm lag}(\mathbf{x}) = 1 + \delta_0(\mathbf{x})\,D(z)
$$

$$
\delta_{\rm eul}(\mathbf{x}) = \mathrm{CIC}\Big[\,\Pi_{2\rm LPT}\big(1+\delta_0 D\big)\Big](\mathbf{x})
$$

条件质量函数积分算子：

$$
N\big(\delta,\,M_t;\,M_{\max}\big)
\;\equiv\;
\int_{M_{\min}}^{M_{\max}}
\left.\frac{\mathrm{d}n}{\mathrm{d}M}\right|_{\delta,\,\sigma(M_{\rm cond})}
\;M\,f_\star(M)\,f_{\rm esc}(M)\,N_\gamma\;
e^{-M_t/M}\;
\mathrm{d}M
$$

半径与质量的换算（top-hat）：

$$
M(R)=\frac{4\pi}{3}\,\rho_c\,\Omega_m\,R^3
$$

### 3.2 四条计算过程

**① 逐格产额**（两条路共用同一个算子）

$$
\dot n_{\rm ion}(\mathbf{x}) \;=\; N\Big(\delta(\mathbf{x}),\;M_t^{\rm cell}(\mathbf{x});\;M_{\max}^{\rm int}\Big),
\qquad
\delta(\mathbf{x}) =
\begin{cases}
\delta_{\rm lag}(\mathbf{x}) & \text{拉格朗日}\\[2pt]
\delta_{\rm eul}(\mathbf{x}) & \text{欧拉}
\end{cases}
$$

只用一个尺度（元胞），**产出一张场**。

**② 拉格朗日：球内光子数 = 产额场的滤波**

$$
\Phi_L(\mathbf{x},R)
\;=\;
\mu\;\frac{\big(W_R * \dot n_{\rm ion}\big)(\mathbf{x})}{1+\delta(\mathbf{x})}
\;=\;
\mu\,\frac{1}{1+\delta(\mathbf{x})}\int \dot n_{\rm ion}(\mathbf{x}')\,W_R(\mathbf{x}-\mathbf{x}')\,\mathrm{d}^3x'
$$

$R$ 只出现在 $W_R$ 里。所以 $\dot n_{\rm ion}$ 算一次，任意 $R$ 由一次 FFT 得到。

**③ 欧拉：先把两个量平滑到 $R$**

$$
\delta_R(\mathbf{x}) = \big(W_R * \delta_{\rm eul}\big)(\mathbf{x}),
\qquad
\log_{10}M_{t,R}(\mathbf{x}) = \big(W_R * \log_{10}M_t\big)(\mathbf{x})
$$

对 $\log$ 平滑等于几何平均（$\log M_{t,R} = \sum_i w_i \log M_{t,i} / \sum_i w_i$），不是算术平均。

**④ 欧拉：用平滑后的量重查一次表**

$$
\Phi_E(\mathbf{x},R)
\;=\;
N\Big(\;
\delta_R(\mathbf{x}),\;
10^{\,\log_{10}M_{t,R}(\mathbf{x})};\;
M_{\max}=M(R)
\;\Big)
$$

$R$ 出现在**三个位置**：$\delta_R$、$M_{t,R}$、上界 $M(R)$；条件方差 $\sigma(M_{\rm cond})$ 与 $\sigma(M(R))$ 也随 $R$ 变。

### 3.3 判据（两条路共用）

$$
\frac{\Phi(\mathbf{x},R)}{(1-x_{\rm HII}^{X})(\mathbf{x})\;\big(1+\mathrm{rec}(\mathbf{x})\big)}
\;>\;1
\qquad\Longrightarrow\qquad
R_{\rm ion}(\mathbf{x})
=
\max\Big\{\,R \;:\; \Phi(\mathbf{x},R)\;\ge\;(1-x_{\rm HII}^{X})(1+\mathrm{rec})\,\Big\}
$$

### 3.4 两个终式差在哪

$$
\frac{\Phi_L}{\mu}
=
\frac{\big\langle N(\delta)\big\rangle_R}{1+\delta}
\qquad\text{vs}\qquad
\Phi_E
=
N\big(\langle\delta\rangle_R,\;M_{t}(R);\;M(R)\big)
$$

$N$ 对 $\delta$ 是非线性的（近似指数），凸性（Jensen）给出方向与量级：

$$
\big\langle N(\delta)\big\rangle_R \;\ge\; N\big(\langle\delta\rangle_R\big),
\qquad
\frac{\big\langle N(\delta)\big\rangle_R}{N\big(\langle\delta\rangle_R\big)}
\;\approx\;
\exp\!\left(\frac{a^2\sigma_{\rm sub}^2}{2}\right)
$$

其中 $\sigma_{\rm sub}$ 是 $R$ 以内、元胞尺度以上那段未分辨的方差，$a=\partial\ln N/\partial\delta$。半径越大，差得越多。

### 3.5 为什么 ④ 不能写成某个场的滤波

若存在场 $f$ 使得

$$
\big(W_R * f\big)(\mathbf{x}) \;\overset{?}{=}\; \Phi_E(\mathbf{x},R)
\qquad \forall R
$$

则左边作为 $R$ 的函数只能经由窗 $W_R$ 线性出现；而右边对 $R$ 的依赖来自三个非线性／尺度相关的入口：

$$
\underbrace{\delta_R}_{\text{平滑}},\quad
\underbrace{M_{t,R}}_{\text{平滑}},\quad
\underbrace{M(R),\,\sigma(M(R))}_{\text{积分限与条件方差}}
$$

最后一项连“线性”都谈不上——它是积分区间和条件方差同时移动。**不存在这样的 $f$。**

这就是“欧拉无法把 $\delta$ 与 $M_t$ 的影响固化进一张场”的严格表述；而拉格朗日的判据恰好形如 $W_R * f$，所以可以。

---

## 4. 文献出处与证据链

那么，这两套做法各自从哪儿来？它们不是本仓库随手分的，也不是同一个年代的产物——出发点、年代和论证方式都不同。下面按因果顺序把这条链走一遍，每一环给出原文、出处，以及它在代码里的落点。

### 4.1 原件

| 文件 | 出处 | 在本链中的作用 |
| :--- | :--- | :--- |
| `Furlanetto2004.pdf` | Furlanetto, Zaldarriaga & Hernquist 2004, ApJ 613, 1（astro-ph/0403697） | 环 1：环境变量只能是 $\delta_R$ |
| `Mesinger2011.pdf` | Mesinger, Furlanetto & Cen 2011, MNRAS 411, 955（arXiv:1003.3878） | 环 2、环 6：21cmFAST 的判据形态 |
| `Trac2022.pdf` | Trac, Chen, Holst, Alvarez & Cen 2022, ApJ 927, 186（arXiv:2109.10375），AMBER | 环 3、环 4：ESF-E 的缺陷与 ESF-L 的定义 |
| `Davies2022.pdf` | Davies & Furlanetto 2022, MNRAS 514, 1302（arXiv:2103.09821） | 环 5：MFP-$\epsilon(r)$ 指数窗 |
| `Davies2025.pdf` | Davies, Mesinger & Murray 2025（arXiv:2504.17254），21cmFAST v4 | 环 5：v4 对两种做法的自述 |

原件存于 `C:\Users\Administrator\Desktop\论文\`。

### 4.2 环 1：环境变量只能是 $\delta_R$

**主张**：excursion set 框架里，一个区域的状态只由它的平滑密度 $\delta_R$ 决定。$R$ 一变，"区域"就换了一个，条件质量函数必须重算。

**出处**：`Furlanetto2004.pdf` §2 与 §3.3，三处逐字。

（a）判据本身就是"平滑密度跨过一个尺度相关的阈值"，式 (4)：

> "$\delta_m \geq \delta_x(m,z) \equiv \delta_c(z) - \sqrt{2K(\zeta)\left[\sigma^2_{\rm min} - \sigma^2(m)\right]}^{1/2}$"

（b）区域归属由"最大满足尺度"定义，而平滑密度是随尺度推进现算的：

> "This suggests that we wish to assign a point in space to an ionized region of mass $m$ **if and only if the scale $m$ is the largest scale for which condition (4) is fulfilled** ... Our problem is analogous to constructing the halo mass function through the excursion set formalism (Bond et al. 1991): starting at $m = \infty$, we move to smaller scales surrounding the point of interest and **compute the smoothed density field as we go along**. Once $\delta_m = \delta_x(m,z)$, we have identified a region with enough sources to ionize itself."

（c）坍缩比例是平滑密度的一元函数（§3.3）：

> "Suppose we select a region with **smoothed overdensity $\delta_0$** ... Then **we know $f_{\rm coll}(\delta_0)$** and hence also $\psi(\delta_0)$ provided that we include only sources contained inside this pixel."

三句各管一半：(a) 说环境量是 $\delta_m$，(b) 说 $m$ 变就重算、没有可以复用的单一尺度，(c) 说 $f_{\rm coll}$ 只由 $\delta_0$ 决定。合起来就是"逐 $R$"的合法性来源。

再往源头追一层：`Furlanetto2004` 不是"拉格朗日空间 + 线性密度"的发明者，而是继承 EPS。原始归属由 `Trac2022.pdf` §III.3.1 写得最直接：

> "In the original version of ESF (**e.g. Bond et al. 1991; Lacey & Cole 1993**), the filtering is done in **Lagrangian ($\boldsymbol{q}$) space on the initial overdensity field**."

同一节接着说明线性外推的约定：

> "Note that the redshift dependence only explicitly shows up in Equation 32, while the other functions and fields **have already been linearly extrapolated to $z = 0$**."

`Davies2025.pdf` §2 在讲 CHMF 采样时，也把源头直接归给 Bond+1991：

> "The first methods for generating these populations rely on the **excursion set formalism (Bond et al. 1991)**, where a random walk is performed on the **Lagrangian density field** in decreasing smoothing scales, and halos form where this smoothed density crosses a redshift-dependent (and possibly scale dependent) barrier."

所以：**"拉格朗日 + 线性外推密度"是 EPS 从 Bond+1991 / Lacey+1993 就带有的默认设定**；`Furlanetto2004` 把它接到 HII 区生长，`Trac2022` 在 ESF-L/ESF-E 对比中把它命名，v4 代码只是把这个老约定实现成元胞积分。

**代码落点**：`IonisationBox.c:748-750` 把 `M_max` 和条件尺度同时取成 `M(R)`——这正是"环境 = 半径 R 的球"的直译。

> 证据强度：**A（逐字）**。

### 4.3 环 2：逐 $R$ 用条件质量函数

**主张**：21cmFAST 把环 1 直接实现成"对每个 $R$ 平滑 $\delta$，用条件质量函数估球内光子数，与球内氢原子数比较"。

**出处**：`Mesinger2011.pdf`（MNRAS 411, 955）§2，两处逐字。

（a）判据的算法形式，$R$ 是显式自变量：

> "Specifically, we flag fully ionized cells in our box as those which meet the criteria $f_{\rm coll}(x,z,R) \geq \zeta^{-1}$, where $\zeta$ is some efficiency parameter and $f_{\rm coll}(x,z,R)$ is **the collapse fraction smoothed on decreasing scales**, starting from a maximum $R_{\rm max}$ Mpc and going down to the cell size, $R_{\rm cell}$."

（b）它自己交代了条件量取自"演化密度"和"条件 PS"：

> "(1) the use of the halo finder to generate ionization fields in DexM (MF07) vs. **using the evolved density field and conditional PS to generate ionization fields in 21cmFAST**"

(b) 是"平滑 $\delta$ 再积分"最直接的文献句：**evolved density field** 提供 $\delta$，**conditional PS** 提供积分。前文那些"pre-filtered density fields"的追述，说的就是这句话的算法形态。

一个限度：Mesinger+11 的 "evolved density field" 是这个代码自己的微扰演化，没有 v4 的 2LPT 与 CIC 堆积；所以它等于"演化密度"，但不等于 `perturbed_field->density` 的逐格数值。**方向一致，细节不同**——`Trac2022` 对 ESF-E 的批评正对着"方向"这一层。

下面三段补上"为什么 $M(R)$ 里的 $R$ 就是判据里的球半径"——这是代码 `RtoM(R)` 的文献依据。全部出自两篇 2004/2011 原文：

（c）判据问的就是"质量 m 的孤立区域能不能自电离"（`Furlanetto2004.pdf` §2）：

> "we again begin with the ansatz of equation (1) and ask whether **an isolated region of mass $m$ is fully ionized or not**. Because it is isolated, the region must contain enough mass in luminous sources to ionize all of its hydrogen atoms; thus we can impose a condition on the collapse fraction: $f_{\rm coll} \geq f_x \equiv \zeta^{-1}$."

（d）$R$ 与 $m$ 一一对应（`Furlanetto2004.pdf` §3.2，式 18 后）：

> "Here **$R(m)$ is the radius of an ionized region of mass $m$**."

这就是"一个 R 对应一个 M"的原文——F2004 以 $m$ 为自变量、$R(m)$ 为导出量；代码里的 `RtoM(R)` 是反过来的写法。

（e）$\sigma$ 由同一个 $R$ 决定，且 $R$ 从大到小扫（`Mesinger2011.pdf` §2，式 14 后 + §2 判据段）：

> "$S_{\min}$ and $S_{R''}$ are **the mass variances on the scales corresponding to the smallest mass sources and $R''$**, respectively, $\delta^{nl}_{R''}$ is **the evolved density smoothed on scale $R''$**."

> "eq. (14) implicitly assumes that **the sources are evenly distributed within $R''$**, which is the same assumption inherent in the ionization algorithm."（同文 §2 脚注 21）

**边界**：两篇都没有逐字写出 $M = \frac{4\pi}{3}\bar\rho R^3$。(d) 给的是 $R(m)$ 这个双射，`RtoM()` 是它的代码实现；说成"论文里的公式"会过头。

**代码落点**：

```748:750:src/py21cmFAST/src/IonisationBox.c
        initialize_nion_conditional_tables(consts->redshift, min_density, max_density,
                                           consts->M_min, rspec.M_max_R, rspec.M_max_R, sc_ptr,
                                           false);
```

```838:845:src/py21cmFAST/src/IonisationBox.c
                            nion_conditional_mcg = evaluate_nion_conditional_mcg(
                                curr_dens, log10_mturn_acg, log10_mturn_mcg,
                                consts->growth_factor, consts->M_min,
                                rspec->M_max_R, rspec->M_max_R, rspec->sigma_maxmass, ...
```

`M_max = Mcond = M(R)`：每个半径一张表、一次全盒查表。这就是环 1 的直译。

> 证据强度：**A（逐字）**。

### 4.4 环 3：这条路的缺陷被定量指出

**主张**：把条件化放在**演化后的欧拉密度**上，会系统性高估塌缩比例。

**出处**：`Trac2022.pdf` §III.3 / §III.3.1，先给命名，再给数值：

> "In an alternative version that is used in some semi-numerical models of reionization, the filtering is done in **Eulerian ($\boldsymbol{x}$) space on the evolved density field**. We will refer to these versions as ESF-L and **ESF-E**, respectively."

> "**ESF-E overpredicts the average collapse fraction by a factor of ≳3**"

> "ESF-L gives **reliably accurate and stable** values ... However, ESF-E gives **highly variable results** that are only in agreement at large smoothing radius $R_s \gtrsim 10\,h^{-1}{\rm Mpc}$."

**独立佐证**：`Davies2025.pdf` §6 把同一现象叫 "CHMF on Grid"：

> "Attempting to correct for this by instead **conditioning the HMFs on the evolved (Eulerian) cell densities**, **overcompensates** and instead results in **spuriously massive halos in the densest cells**... This results in ''CHMF on Grid'' **overestimating the 21cm large scale power**."

**`Davies2025` 这句自己引了谁**：同句括号逐字写明——

> "e.g. **footnote 4 in Sobacchi & Mesinger 2014**; **Fig 13 in Trac et al. 2022**"

所以"欧拉密度过补偿"这条链不是 Davies2025 首创：最早的提示归到 Sobacchi & Mesinger 2014 脚注 4，定量图归到 Trac2022 Fig. 13，Davies2025 是在 §6 转述这个判断。另在 §6 脚注 18，`Davies2025` 把 "CHMF on Grid" 类比为：

> "This model is analogous to the source models labelled **FFRT-P in Davies & Furlanetto (2022)** or **ESF-E in Trac et al. (2022)**"

即它承认这个坏模型对应的是 Davies+2022 的 FFRT-P / Trac+2022 的 ESF-E，而不是原始的 EPS/ESF-L。

**代码落点**：

```443:459:src/py21cmFAST/src/EmissivityFields.c
        } else {
            dens_pointer = perturbed_field->density;   // 欧拉：由 PERTURB_ALGORITHM 决定
        }
```

**一个重要限定**：`perturbed_field->density` 是线性场还是堆积场，由 `PERTURB_ALGORITHM` 决定，不由 `SOURCE_MODEL` 决定：

| `PERTURB_ALGORITHM` | `perturbed_field->density` | 是不是 "evolved density" |
| :--- | :--- | :--- |
| `LINEAR` | `growth_factor * δ_IC`（`PerturbedField.c:87`） | **不是**，仍是 $\delta_{\rm lin}$ |
| `ZELDOVICH` / `2LPT`（默认） | 位移 + CIC 堆积（`PerturbedField.c:108-135`） | **是** |

所以"欧拉路径喂堆积密度"只在**默认 2LPT 配置**下成立。切到 `LINEAR`，E 路径用的也是 $\delta_{\rm lin}$，此时 Trac2022 对 ESF-E 的批评不适用——它批评的是 "**evolved** (Eulerian) cell densities"，关键词是 evolved，不是 Eulerian。

E/L 分类是**积分算子**的选择，线性/非线性是**输入场**的选择，两者独立。`inputs.py` 里没有 `SOURCE_MODEL × PERTURB_ALGORITHM` 的交叉约束，两个组合都能跑。

不过代码有个实现层的不对称：L 路无条件取 `ini_boxes->lowres_density × growth_factor`（`EmissivityFields.c:459` + `map_mass.c:287-289`），**不管开关设什么**；E 路才随开关变。这是实现写死，不是理论要求。

这与 §1.2 表里"欧拉用 `perturbed_field->density`"是同一件事；此处补上了它的文献评价与配置限定。

> 证据强度：**A（逐字）**。两篇独立文献，说法一致；代码归因已按开关细分。

### 4.5 环 4：替代方案——元胞尺度积分 + 2LPT

**主张**：把积分固定在**拉格朗日元胞尺度**做一次，再用 2LPT 把产额搬到欧拉网格。

**出处**：`Trac2022.pdf` §III.3 / §III.3.1，两句。

**这一环的引用关系要分两轨**：

- `Davies2025.pdf` **确实引用了** `Trac2022`（正文 3 处 + 参考文献第 2370 行），但引的全是 **ESF-E / Fig. 13 / "CHMF on Grid" 类比**（§4.4 用），**从未引 ESF-L**。
- 这里引 ESF-L 原句，依据是**代码注释** `inputs.py:801`：`L-INTEGRAL` "Analagous to the 'ESF-L' model described in Trac+22"。是维护者做的归因，不是 v4 论文的说法。文档引它是在解释代码，不是在追 v4 论文的方法来源。

（a）滤波（即条件化）作用在**初始**密度场上，这是 ESF-L 的定义：

> "In the original version of ESF, the filtering is done in **Lagrangian ($\boldsymbol{q}$) space on the initial overdensity field**."

（b）具体做法：拉格朗日空间算塌缩质量，再搬到欧拉位置：

> "For **ESF-L**, we calculate the collapsed fraction and mass in **Lagrangian space**, $m_{\rm coll}(\boldsymbol{q})=f_{\rm coll}(\boldsymbol{q})\,m_p$ ... **move the particles to their comoving positions $\boldsymbol{x}$**, and then **assign the collapsed mass to the interlaced meshes** to obtain the halo mass density field $\rho_h(\boldsymbol{x})$."

(a) 与 (b) 合起来是"初始场条件化 → 位移 → 网格化"三步，与 `L-INTEGRAL` 的实现逐条对应。

**代码落点**：三步与原文一一对应。

```443:459:src/py21cmFAST/src/EmissivityFields.c
            dens_pointer = ini_boxes->lowres_density;   // ① 拉格朗日：IC 盒，位移前
```

```287:290:src/py21cmFAST/src/map_mass.c
                    curr_dens = dens_pointer[dens_index];
                    if (source_model_uses_lagrangian_grids(SOURCE_MODEL)) {
                        curr_dens *= growth_factor;
```

```294:303:src/py21cmFAST/src/map_mass.c
                        for (axis = 0; axis < 3; axis++) {
                            pos[axis] += vel_pointers[axis][vel_index] * velocity_displacement_factor[axis];
```

```314:340:src/py21cmFAST/src/map_mass.c
                    do_cic_interpolation(emissivity_fields->n_ion, pos, out_dim,
                                         properties.n_ion * vol_ratio_out);
```

① 元胞尺度积分 → ② 位移只改 `pos`，不回头改 `curr_dens` → ③ CIC 摊到欧拉格点。原句里的 "move the particles" 和 "assign ... to the meshes" 正是②③。

> 证据强度：**A（逐字）**。

### 4.6 环 5：v4 换了滤波对象，但理由不是"更准"

**先更正一处归属**：`Davies2025.pdf` §4 那段话讲的是**辐射场累积**（式 20–22，comoving distance $R(z,z')$ 上的发射率），不是电离判据（式 23–24）。两者在文中紧邻但不同：前者算 $J_i$ 与加热率，后者算电离。把前者当成"判据换形"的证据是错位的。

**论文给的理由，逐句看**。以下五段全部出自 `Davies2025.pdf` §4（含该节脚注），出处逐条标在引文前。

旧法为什么那样做（`Davies2025.pdf` §4，式 20 前）：

> "This was done **to speed up the calculation** as both the absorbing IGM and emitting galaxies were calculated directly from density fields **pre-filtered** with the same window functions."

一张预滤波密度场，源与吸收体共用，省一次滤波。这是**效率**理由，不是精度理由。

新法为什么可以做（`Davies2025.pdf` §4，式 20 后）：

> "With the **discrete source field** in 21cmFASTv4, we can directly use the previous inhomogeneous emissivity fields $\epsilon_i(x,z')$ and a spherical shell filter of finite width."

理由只有一条：**源离散了，各 $z'$ 的场本来就有**。文中没有说"更准"。

壳层为什么必须有宽度（`Davies2025.pdf` §4 脚注 15）：

> "The numerical (trapezoidal) integration of equation 20 forces us to use a finite $\Delta R \equiv R_{\rm o}-R_{\rm i}$. We confirm that if we use the infinitely thin spherical shell limit window function (i.e. $\Delta R \rightarrow 0$), we obtain **noticeable aliasing** and **miss small scale emissivity fluctuations**."

这是全节**唯一**的精度论证，且是**否定性检验**（不用有限宽会混叠），而不是"新法优于旧法"。

**电离判据那一步**（式 23–24）的理由，就一句（`Davies2025.pdf` §4，式 24 前）：

> "In previous versions of the code we used a **spherical top-hat or sharp-k filter** ... **Since we use a discrete ionizing source field**, here we implement the **exponential window function** suggested by **Davies & Furlanetto (2022)** (their **MFP-$\epsilon(r)$** method)"

写成"滤波核的选择"，理由是"源离散"。`Davies2025.pdf` §4 脚注 17 以 "EoR history is insensitive to this choice" 作稳健性支撑，同样不是精度论证。

**论文没给的**：没有"滤波场比逐 $R$ 重算更准"的论证，也没有两种判据的数值对比。真正讲"更准"的是 `Trac2022.pdf`（ESF-E 高估 $\gtrsim 3$ 倍），但那是**欧拉 vs 拉格朗日**的比较。

**两组对立不等价，不能混用**：

| 对立 | 变的是什么 | 谁论证过 |
| :--- | :--- | :--- |
| 欧拉 / 拉格朗日 | **输入场**：堆积密度 vs IC 密度 | `Trac2022`（有数值） |
| 逐 $R$ 重算 / 滤波场 | **积分算子**：每 $R$ 查条件质量函数 vs 一次 FFT | 无人论证，只陈述"源离散所以可以" |

21cmFAST 把两组绑在一起改了（E 用前者的输入 + 前者的算子，L 用后者的输入 + 后者的算子），所以读起来像一件事。文献只论证了第一组。

**代码落点**（对应式 23–24 那一步，不是辐射场）：

```1478:1478:src/py21cmFAST/src/IonisationBox.c
            prepare_box_for_filtering(emissivity_fields->n_ion, ...);   // 拉格朗日：滤波 n_ion
```

```953:958:src/py21cmFAST/src/IonisationBox.c
                if (!lagrangian_source_grids) {
                    ...   // 只有欧拉才需要滤波 deltax / mturn 并逐 R 查表
```

```620:622:src/py21cmFAST/src/IonisationBox.c
                astro_options_global->USE_EXP_FILTER ? FILTER_EXP_MFP : consts->hii_filter;
```

最后一行就是式 23–24 的指数窗：`USE_EXP_FILTER` 打开即 MFP-$\epsilon(r)$。`Davies2022.pdf` 在这里的位置是**滤波核的来源**，不是判据的来源。

另外 `Davies2025.pdf` §6 对旧法的称呼，正是我们说的"v3 Default"：

> "mean abundances are calculated from CHMFs in **expanding spherical volumes centred on each cell**."

> 证据强度：**A（逐字）**；但归因是**可行性与效率**，不是精度。

### 4.7 环 6：判据本体两路共用

```1125:1126:src/py21cmFAST/src/IonisationBox.c
                    if ((curr_nion_acg + curr_nion_mcg >
                         (1. - xHII_from_xrays) * (1.0 + rec))) {  // IONIZED!!
```

左边在 E 里是"重算的球内光子数"，在 L 里是"滤波后的光子场"；右边两路完全一样。**同一行判据，两种分子。**

判据的文献原型，`Mesinger2011.pdf` §2 第一句：

> "The foundation of this approach is to require that **the number of ionizing photons inside a region be larger than the number of hydrogen atoms it contains**."

代码里的 `curr_nion_acg + curr_nion_mcg` 与 `(1. - xHII_from_xrays) * (1.0 + rec)` 就是这两半：左边光子数（含 X 光贡献的电离），右边氢原子数加复合。`xHII_from_xrays` 是 21cmFAST 后来的扩展，2011 年原文没有。

> 证据强度：**A（逐字 + 代码）**；判据形态上承环 2。

### 4.8 代码 ↔ 文献对照

| 代码位置 | 行为 | 对应文献 |
| :--- | :--- | :--- |
| `EmissivityFields.c:459` | 欧拉喂 `perturbed_field->density`（堆积） | `Trac2022` ESF-E 的输入 |
| `EmissivityFields.c:457` | 拉格朗日喂 `lowres_density`（线性） | `Trac2022` §III.3.1 |
| `map_mass.c:289` | `curr_dens *= growth_factor` | `Furlanetto2004` / `Mesinger2011` 的 $\delta(z)$ 约定 |
| `map_mass.c:294-303` | 位移只改 `pos` | `Trac2022`：$m_{\rm coll}(q)$ 之后再搬位置 |
| `map_mass.c:314-340` | CIC 摊到欧拉格点 | 同上 "assign ... to the meshes" |
| `IonisationBox.c:1554` | 每个 $R$ 建表 | `Mesinger2011` 判据的逐 $R$ 性质 |
| `IonisationBox.c:748-750` | `M_max = M(R)` | 同上（球装不下的晕不计） |
| `IonisationBox.c:1478` | 滤波 `n_ion` | `Davies2025` §4 式 23–24 前一句 |
| `IonisationBox.c:622` | `USE_EXP_FILTER ? FILTER_EXP_MFP : hii_filter` | `Davies2022` MFP-$\epsilon(r)$ |
| `IonisationBox.c:1125` | 光子数 > 氢原子数 | `Mesinger2011` 判据本体 |

### 4.9 这条链的四处薄弱环节

写文档时容易把环 4 与环 5 混成"L 全部来自 Trac+22"，实际不是。四点要留住：

1. **环 4 与环 5 是两篇文献的拼接。** `Trac2022` 只给"元胞积分 + 位移"，**没有**"滤波光子场进判据"这一步；后者是 v4 自己接的。代码注释 `inputs.py:801` 只写 "Analogous to the 'ESF-L' model described in Trac+22"，容易读成整条判据都出自该文——**这是注释的过度归因**。

2. **环 1 与环 2 的判据形式不同，不能互相顶替。** `Furlanetto2004` 的式 (4) 是"自电离"阈值（$\delta_m \geq \delta_x(m,z)$），`Mesinger2011` 是 $f_{\rm coll} \geq \zeta^{-1}$，代码用的是后者（球内光子数 vs 氢原子数）。环 1 提供的是**为什么必须逐 $R$**，环 2 提供的是**整数场怎么算**——两者原句已各自补入 §4.2、§4.3，但引用时别把式 (4) 当成代码判据的出处。

3. **$J_{21}$ 取哪一帧，五篇里都没有。** `Davies2025` §4 只有一句泛话：

   > "computing inhomogeneous radiation fields and **taking into account feedback from previous time-steps**"

   它指向 Sobacchi & Mesinger 2013、Qin et al. 2020、Muñoz et al. 2022，但全文**不出现 $J_{21}$ 符号**。所以"LW 反馈滞后一步"这件事，文献层面只有"反馈量取上一时间步"这个总体说法，**没有针对 $J_{21}$ 的具体约定**。

4. **"discrete" 指的是晕，不是体元。** `Davies2025` §2.2 的离散源是 DexM + CHMF sampler 采出的晕（有位置、有质量），§4 的 "discrete source field" 就是这批晕被网格化后的场。`L-INTEGRAL` 没有晕级离散，它的"离散"只到体元（${\rm HII\_DIM}^3$），产额经 `do_cic_interpolation` 摊平后同样是一个欧拉场。所以 `L-INTEGRAL` 复用"滤波场"这个判据形式时，**真正满足的前提是"逐 $z'$ 存了场"，不是"源离散"**——滤波只需要场。代码注释 `inputs.py:801` 用 "Analogous to" 而非 "same as"，这个措辞是准确的。

---

## 5. 差异清单

| 维度 | 拉格朗日 | 欧拉 |
| :--- | :--- | :--- |
| 密度自变量 | $\delta_0 \times D(z)$（线性） | `perturbed_field->density`（位移堆积） |
| 源场 | `n_ion(x)`，一个 | $N_R(x)$，每个 $R$ 一张 |
| 平滑对象 | 光子场 | 密度场 + $M_t$ 场 |
| 积分上限 | `M_max_integral`（固定） | $M(R)$（随 $R$ 变） |
| 条件方差 | 无 | $\sigma(M(R))$（随 $R$ 变） |
| 每个 $R$ 的开销 | 1 次 FFT | 1 次 FFT + 建表 + 全格点查表 |
| 平均的对象 | $N(\delta_i)$ | $\delta_i$ |
| 偏误方向 | 忽略格间相关 → 偏高 | 抹平球内结构 → 偏低 |
| 判据中额外修正 | $\div (1+\delta)$ | 无（表内已归一） |

两条路径的偏误方向相反，所以**参数不能互借**：用欧拉标定的 `F_STAR10` 去跑 L，会偏晚；反之偏早。要做模型对比，应先各自校准到同一个 τ（光学深度）或同一个 z_reion。

表里这些差异，多数是 §4 那些文献选择的结果；但有几处不是设计，而是现状。下面三处值得单独记一笔。

---

## 6. 三处值得警惕的地方

### 6.1 E 模式下 EF 的 `n_ion` 无人消费

`IonisationBox.c` 里只有 L 分支读 `emissivity_fields->n_ion`（`:1478`、`:1061`）。E 模式只取两个标量 `log10_mturn_ave_*`。而 `map_mass.c:317-319` 的 CIC 摊派是**无条件**的——`sfrd`、`xray` 都有 `USE_TS_FLUCT` 开关，唯独 `n_ion` 没有。

于是"欧拉 + 关自旋温度"这个组合下，逐格求值 + CIC 是纯开销。

### 6.2 两侧 `ScalingConstants` 口径可能不一致

```c
// EmissivityFields.c:420-422
if (astro_options_global->HALO_SCALING_RELATIONS_MEDIAN) {
    _ev_consts = mimic_scatter_in_consts(consts);
}
```

EF 在 `MEDIAN=True` 时会先做中位数→均值的换算（`F_STAR10` 乘 `exp(σ²/2)`，并重算 `Mlim_Fstar`）；`IonisationBox.c` 里 `grep -c mimic` 为 0，不做这一步。也就是说 E 模式的两侧可能在用**不完全相同的 $M_t(R)$**，而 `fix_mean` 的分子分母恰好来自这两侧。

### 6.3 `M_turn` 的逐格场没有存下来

EF 里 `log10_mturn_acg_grid` 是函数内局部数组，算完即 `free`（`EmissivityFields.c:805`），结构体里只有平均值。E 模式因此只能整段重算（`calculate_mcrit_boxes`，117 行），文件自己留了 TODO：

```c
// IonisationBox.c:392-394
// TODO: This functions is almost identical to get_log10_turnovers in EmissivityFields.c
// (the main difference is that here we work with arrays with FFT padding).
// It would be nice to merge them into a single function
```

padding 不是真障碍——`prepare_box_for_filtering` 本来就是干"紧凑 float → 填充复数缓冲"的。真障碍是 6.2。

---

## 7. 一句话总结

> **发射场盒两条路径算的是同一个 $N(\delta)$，分叉在 $\delta$（线性 vs 堆积）。电离盒两条路径问的是不同的问题：L 问"球内有多少光子"，E 问"球平均下来产多少光子"。前者可加，一次算完；后者把 R 写进了函数，只能每个 R 重算。**

这条分野在文献里有完整的来路（§4）：环境变量取 $\delta_R$ 来自 `Furlanetto2004`，逐 $R$ 实现来自 `Mesinger2011`，"元胞积分 + 位移"来自 `Trac2022` 的 ESF-L，而"用滤波场代替重算"是 v4 在 `Davies2025` §4 里接上去的最后一环。**代码不是自己发明了两种做法，而是把相隔二十年的两套约定并存在了同一个可执行文件里。**

（本文覆盖代码路径、数学差别与文献出处；参数取值与红移序列另见 `setup_radii` 与 `Z_HEAT_MAX` 的说明。文献原件存于 `C:\Users\Administrator\Desktop\论文\`。）
