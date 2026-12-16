# 源场交给下游的四个过程

> 本文回答两个问题：**光子摊到格子上以后，电离场与 X 射线各拿它做什么**；以及**发射率场与发射率是什么关系**。
>
> §0 是这两个问题的结论（算法口径，不含物理推导），放在最前面；§1 起是**四个消费源场的过程**各自的物理公式与代码落点；**§6.1 循环的层次与方向**（六层循环各自的走向与理由）；**§9 逐式解析**——每条公式的符号、形状来由、代码落点，编号与 §0–§5 一一对应。

---

## §0 摊完之后：两条下游各拿什么

### 0.1 对照表

| 下游 | 取 HaloBox 的哪个场 | 变换 | 产物 | 代码 |
| :--- | :--- | :--- | :--- | :--- |
| 电离场 | `n_ion`（光子数/体积） | 按尺度 R 滤波 → ÷重子密度 → ×效率 | $x_{\rm HII}$ | `IonisationBox.c:1476, :1065, :1112` |
| 电离场 | `whalo_sfr`（速率） | 按尺度滤波 → ÷重子密度 → ×γ 前因子 | $\Gamma_{12}$ | `IonisationBox.c:1479, :1123-1125` |
| X 射线 | `halo_sfr`、`halo_sfr_mini`、`halo_xray` | 球壳平均 → 逐档回溯累加 → ×谱表 | `dxheat_dt`、`dxlya_dt`、`dstarlya_dt` | `SpinTemperatureBox.c:762-776, :1672-1720` |
| X 射线 | `log10_Mcrit_MCG_ave` | 直接取值 | 谱积分表的频率下限 $\nu_{\min}$ | `SpinTemperatureBox.c:776, :828-837` |

**X 射线那一支不碰 `n_ion`**：`UpdateXraySourceBox` 的入参里只有 SFR 与 X 射线发光率，没有电离光子数。两条支从同一批源场出发，取的是不同的列。

### 0.2 电离场的三步

$$
\text{(a)}\quad \tilde n_R[k]=\big\langle \texttt{n\_ion}\big\rangle_R
$$

$$
\text{(b)}\quad f_{\rm coll}[k]=\tilde n_R[k]\cdot\frac{1}{\bar\rho_b(1+\delta_k)}\cdot\texttt{mean\_fix\_term}
$$

```c
// IonisationBox.c:1065
    curr_fcoll *= 1 / (RHOcrit * cosmo_params_global->OMb * (1 + curr_dens));
```

$$
\text{(c)}\quad
f_{\rm coll}\,\zeta_{\rm eff}+f_{\rm coll}^{\rm mini}\,\zeta_{\rm eff}^{\rm mini}
\;\mathbf{>}\;
\big(1-x_{\rm HII}^{\rm Xray}\big)\big(1+n_{\rm rec}\big)
\;\Longrightarrow\; x_{\rm HII}=1
$$

```c
// IonisationBox.c:1112-1114
    if ((curr_fcoll * consts->ion_eff_factor + curr_fcoll_mini * consts->ion_eff_factor_mini >
         (1. - xHII_from_xrays) * (1.0 + rec))) {  // IONIZED!!
```

判据成立时把这一格直接标成**完全电离**（`neutral_fraction = 0`，`:1145`；开 `IONISE_ENTIRE_SPHERE` 则把整个球清零）。判据不成立时，**只有最小那一档**（`R_index == 0`，也是档循环的最后一档）才写中间值，按"还剩下多少中性"算：`res_xH = 1 − ζ·f_coll − ζ^mini·f_coll^mini − x_HII^Xray`，再夹到 $[0,1]$（`:1161-1188`）；中间那些档只做"达标就全电离"的是非判断，不写中间值。

右边那个 $(1-x_{\rm HII}^{\rm Xray})$ 是**X 射线影响电离判据的唯一入口**：X 射线在前面算自旋温度时已经把一部分氢电离掉了，紫外光子只需要处理剩下的那些中性氢，所以判据拿 $(1-x_{\rm HII}^{\rm Xray})$ 去比。这个数就是 TsBox 传过来的电子分数场按当前尺度滤波后的值（`:1098`；不开 `USE_TS_FLUCT` 时取 0）。

### 0.3 X 射线的三步

$$
\text{(a)}\quad \bar L_X(R_k)=\frac{1}{V_{\rm shell}}\int_{R_{\rm in}}^{R_{\rm out}}\texttt{halo\_xray}(z''_k)\,d^3r
$$

$$
\text{(b)}\quad
\widehat L_X=\frac{\sum_k w_k(1+z''_k)^{-\alpha_X}\bar L_X(R_k)}{\sum_k w_k},
\qquad w_k=\Delta z''_k\frac{dt}{dz''}\Big|_{z''_k}
$$

$$
\text{(c)}\quad
\frac{dT_K}{dt}\Big|_X=\underbrace{\widehat L_X\times 10^{38}}_{\text{还原单位}}\times\mathcal T_{\rm heat}[x_e][R_k]
$$

```c
// SpinTemperatureBox.c:1676-1677、:1705-1712
    xray_sfr = source_box->filtered_xray[R_ct * HII_TOT_NUM_PIXELS + box_ct] *
               z_edge_factor * xray_R_factor * 1e38;
    dxheat_dt_box[box_ct] += xray_sfr * (freq_int_heat_tbl_diff[xidx][R_ct] * ival + ...);
```

### 0.4 发射率场 ↔ 发射率

**发射率**是强度量：单位体积、单位时间发出的量，$\varepsilon(\mathbf x)=dQ/(dV\,dt)$。

**发射率场**是它作为空间坐标函数的离散化——网格第 $k$ 个格子的值：

$$
\boxed{\;\varepsilon[k]=\frac{1}{V_c}\int_{V_k}\varepsilon(\mathbf x)\,d^3x\;\approx\;\varepsilon(\mathbf x_k)\;}
$$

即**体元平均**，不是点采样；体元内源分布均匀或体元足够小时两者相等。

三级的量纲分野：

| 层级 | 量纲 | 例子 | 代码 |
| :--- | :--- | :--- | :--- |
| 广延量（总量） | 数 / 能量·时间⁻¹ | 一朵晕的 $N_{\rm ion}$、$L_X$ | `P_h[...]`（`HaloBox.c:98`） |
| 落到格子（仍广延） | 同上，但归属某个格子 | $\sum_i w_iP_h$ | CIC（`map_mass.c:423-433`） |
| **发射率场** | 数·体积⁻¹·时间⁻¹ 或 能量·体积⁻¹·时间⁻¹ | `whalo_sfr`、`halo_xray` | `× cell_vol_inv`（`map_mass.c:459-465`） |
| 盒子总量 | 对全场积分 | $\sum_k\varepsilon[k]V_c=\sum_hP_h$ | 守恒式 |

流水线：

$$
\underbrace{P_h}_{\text{广延（每朵晕）}}
\;\xrightarrow{\text{CIC}}\;
\underbrace{\sum_i w_iP_h}_{\text{广延（每格）}}
\;\xrightarrow{\times\,1/V_c}\;
\underbrace{\varepsilon[k]}_{\text{发射率场}}
$$

两个货币各自的发射率场：

$$
\texttt{whalo\_sfr}[k]=\frac{\texttt{n\_ion}[k]}{t_\star t_H}\quad[\text{光子数}\cdot V^{-1}t^{-1}]
\qquad \texttt{map\_mass.c:341-345}
$$

$$
\texttt{halo\_xray}[k]\quad[\,10^{38}\,{\rm erg\,s^{-1}}\cdot V^{-1}\,]\qquad \texttt{map\_mass.c:462}
$$

**`n_ion` 是"累计光子数的体密度"，不是发射率**；`whalo_sfr`（率）与 `halo_xray`（能量率）才是发射率场。电离判据能直接拿 `n_ion` 跟无量纲的 1 比，正因为它换成了"每重子光子数"而不是率。

---

## §1 四个过程总览

| 编号 | 过程 | 输入场 | 物理量 | 货币 | 产物 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| P1 | 电离判据 | `n_ion` | 每重子光子数 vs 复合数 | 光子**数** | $x_{\rm HII}$ |
| P2 | 光致电离率 | `whalo_sfr` | 每原子电离率 | 光子**率** | $\Gamma_{12}$ |
| P3 | X 射线沉积 | `halo_xray`（+`log10_Mcrit_MCG_ave`） | 能量沉积率 | **能量**率 | `dxheat_dt`、`dxion_source_dt`、`dxlya_dt` |
| P4 | 恒星 Ly-α | `halo_sfr`、`halo_sfr_mini` | Ly-α 光子注入率 | 光子**数** | `dstarlya_dt` |

调用顺序：`HaloBox` → `TsBox`（P3、P4）→ `IonisedBox`（P1、P2）。

---

## §2 过程一：电离判据（紫外光子数守恒）

### 2.1 物理式

一个区域在恒星形成时标 $t_\star t_H$ 内发出、并逃逸出来的电离光子数，与该区域的中性氢原子数加上已累计的复合次数比较：

$$
\underbrace{\frac{n_\gamma}{n_b}}_{\text{每重子光子数}}
\;>\;
\underbrace{1}_{\text{每个原子电离一次}}+\underbrace{n_{\rm rec}}_{\text{累计复合/重子}}
$$

写成代码里的形式（左边换成效率因子 × 滤波后的场）：

$$
\zeta_{\rm eff}\frac{n_\gamma}{n_b}
+\zeta_{\rm eff}^{\rm mini}\frac{n_\gamma^{\rm mini}}{n_b}
\;>\;
\big(1-x_{\rm HII}^{\rm Xray}\big)\big(1+n_{\rm rec}\big)
$$

### 2.2 每重子光子数怎么来

$$
\frac{n_\gamma}{n_b}=\frac{\langle \texttt{n\_ion}\rangle_R}{\bar\rho_b(1+\delta)}\times\texttt{mean\_fix\_term}
$$

```c
// IonisationBox.c:1053、1058、1065
    curr_fcoll = *((float *)fg_struct->stars_filtered + index_f);
    curr_fcoll = mean_fix_term_acg * curr_fcoll;
    ...
    curr_fcoll *= 1 / (RHOcrit * cosmo_params_global->OMb * (1 + curr_dens));
```

`mean_fix_term_acg = box->mean_f_coll / rspec.f_coll_grid_mean`（`:1021`），是光子守恒的重标定。

### 2.3 效率因子 $\zeta$ 的两支

```c
// IonisationBox.c:164-165
        consts->ion_eff_factor_gl = sc.pop2_ion * sc.fstar_10 * sc.fesc_10;
        consts->ion_eff_factor_mini_gl = sc.pop3_ion * sc.fstar_7 * sc.fesc_7;
```

$$
\zeta=N_{\rm ion}^{\rm II}f_{\star,10}f_{{\rm esc},10},\qquad
\zeta^{\rm mini}=N_{\rm ion}^{\rm III}f_{\star,7}f_{{\rm esc},7}
$$

拉格朗日源网格下两者取 1：

```c
// IonisationBox.c:170-178
    // The halo fields already have Fstar,Fesc,nion taken into account, so their global factor
    // differs from the local one
    if (consts->lagrangian_source_grids) {
        consts->ion_eff_factor = 1.;
```

因为 `n_ion` 里**已经**含了 $f_\star f_{\rm esc}N_{\rm ion}$，再乘一次就重复。

### 2.4 复合数 $n_{\rm rec}$

$$
dn_{\rm rec}=\alpha_{\rm B}\big(z_{\rm eff},\,\Gamma_{12}\big)\,\Big|\frac{dt}{dz}\Big|\,dz\,x_{\rm HII},
\qquad
z_{\rm eff}=(1+\delta)^{1/3}(1+z)-1
$$

```c
// IonisationBox.c:1273-1291
                    z_eff = pow(curr_dens, 1.0 / 3.0);
                    z_eff *= (1 + consts->stored_redshift);
                    dNrec = splined_recombination_rate(z_eff - 1., box->ionisation_rate_G12[idx]) *
                            consts->fabs_dtdz * consts->dz * (1. - box->neutral_fraction[idx]);
                    box->cumulative_recombinations[idx] =
                        previous_ionize_box->cumulative_recombinations[idx] + dNrec;
```

$z_{\rm eff}$ 是**亚网格密度增强**修正后的有效红移；$\alpha_{\rm B}$ 的第二个自变量是 Γ₁₂——这就是 P2 回头影响 P1 的地方。

### 2.5 部分电离：只有最小那一档给中间值

判据成立 → 直接标成完全电离：`neutral_fraction = 0`（`:1145`；开 `IONISE_ENTIRE_SPHERE` 时改为把整个球清零，`:1147-1152`）。

判据不成立 → 只有当 `R_index == 0`（最小档，也是档循环的最后一档）才写中间值，按"剩余中性"算：

$$
x_{\rm HI}=\mathrm{clip}\Big[1-\zeta f_{\rm coll}-\zeta^{\rm mini}f_{\rm coll}^{\rm mini}-x_{\rm HII}^{\rm Xray},\ 0,\ 1\Big],
\qquad
x_{\rm HII}=1-x_{\rm HI}
$$

代码里的 `res_xH` 就是这里的 $x_{\rm HI}$（`:1161-1188`）；夹到 $[0,1]$ 是为了欠密度格不越界。

三条对照着看就清楚了：

- **为什么只有最小档写中间值**：最小滤波尺度对应单个电离泡，泡壁之外还有中性氢，"部分电离"这个状态只在那一档说得通；更大尺度上泡已经连片，是非判断就够。
- **为什么要减掉 $x_{\rm HII}^{\rm Xray}$**：X 射线电离掉的那部分不能再算进紫外光子的账（代码注释原话是 "we need to exclude xHII_from_xrays"）。
- **为什么已经全电离的格子不会被后面的档改回来**：`else if` 的条件里有 `neutral_fraction > TINY`，一旦被置成 0，后面更小的尺度就不会再进来覆盖它（档循环按半径从大到小扫，`:1524`）。**所以最终结果等价于"取各档中最电离的那个结论"，但代码里不是 `max`，而是"置 0 之后不再覆盖"。**

---

## §3 过程二：光致电离率 $\Gamma_{12}$

### 3.1 物理式

$$
\Gamma_{12}=R_k\cdot\frac{\gamma_{\rm pref}}{1+\delta_k}\cdot\widetilde{\dot N^{\rm w}}[k]
$$

其中 $\widetilde{\dot N^{\rm w}}$ 是 $f_{\rm esc}$ 加权 SFR 场按尺度 R 滤波后的值（即逃逸出来的电离光子**率**密度），$R_k$ 是滤波尺度。

```c
// IonisationBox.c:1123-1125
                                box->ionisation_rate_G12[index_r] =
                                    rspec.R * consts->gamma_prefactor / (1 + curr_dens) *
                                    (*((float *)fg_struct->sfr_filtered + index_f));
```

### 3.2 前因子的完整展开

```c
// IonisationBox.c:212-215
    consts->gamma_prefactor = pow(1 + redshift, 2) * physconst.cm_per_Mpc * physconst.sigma_HI *
                              astro_params_global->ALPHA_UVB /
                              (astro_params_global->ALPHA_UVB + 2.75) * N_b0 *
                              consts->ion_eff_factor / 1.0e-12;
```

$$
\gamma_{\rm pref}=(1+z)^2\cdot\frac{\rm cm}{\rm Mpc}\cdot\sigma_{\rm HI}\cdot
\frac{\alpha_{\rm UVB}}{\alpha_{\rm UVB}+2.75}\cdot N_{b0}\cdot\zeta_{\rm eff}\times10^{12}
$$

- $(1+z)^2$：数密度随膨胀稀释与路径长度的合并；
- $\sigma_{\rm HI}$：Lyman 极限处的电离截面；
- $\alpha_{\rm UVB}/(\alpha_{\rm UVB}+2.75)$：SED 在 $\nu>\nu_{\rm LL}$ 上按幂律积分出来的谱形因子；
- $N_{b0}$：今天的重子数密度；
- $10^{12}$：把单位换成 $10^{-12}\,{\rm s^{-1}}$（故字段名 G12）。

### 3.3 两条源网格下的不同收尾

```c
// IonisationBox.c:216-222
    if (consts->lagrangian_source_grids)
        consts->gamma_prefactor /= RHOcrit * cosmo_params_global->OMb;
    else
        consts->gamma_prefactor = consts->gamma_prefactor / (sc.t_h * sc.t_star);
    consts->gamma_prefactor_mini =
        consts->gamma_prefactor * consts->ion_eff_factor_mini / consts->ion_eff_factor;
```

- **拉格朗日源网格**：场已是"每体积的光子率"，故 ÷$\bar\rho_b$ 换成"每重子"；
- **旧路**：场是累计量，故 ÷$(t_h t_\star)$ 换成率。

### 3.4 Γ₁₂ 的下游

$$
\Gamma_{12}\;\longrightarrow\;\alpha_{\rm B}(z_{\rm eff},\Gamma_{12})\;\longrightarrow\;n_{\rm rec}\;\longrightarrow\;\text{判据}
$$

非均匀复合时，光子被吸收在近处形成局部电离背景，复合率随之升高——P2 就是这样进入 P1 的。

---

## §4 过程三：X 射线沉积（能量货币）

### 4.1 源：逐档回溯累加

$$
\bar L_X(R_k)=\frac{1}{V_{\rm shell}}\int_{R_{\rm in}}^{R_{\rm out}}\texttt{halo\_xray}(z''_k)\,d^3r,
\qquad
\widehat L_X=\sum_k\frac{w_k(1+z''_k)^{-\alpha_X}}{\sum_j w_j}\,\bar L_X(R_k)
$$

```c
// SpinTemperatureBox.c:1578
            xray_R_factor = pow(1 + zpp, -(astro_params_global->X_RAY_SPEC_INDEX));
// :1676-1677
                        xray_sfr = source_box->filtered_xray[R_ct * HII_TOT_NUM_PIXELS + box_ct] *
                                   z_edge_factor * xray_R_factor * 1e38;
```

### 4.2 三张谱积分表

$$
\mathcal T_{\rm heat}(x_e,R)=\int_{\nu_{\min}}^{\nu_{\max}}
\Big(\frac{\nu}{\nu_0}\Big)^{-\alpha_X-1}
\sum_{i\in\{{\rm HI,HeI,HeII}\}}
f^{(i)}_{\rm heat}(E,x_e)\,h(\nu-\nu_i)\,x_i\,\sigma_i(\nu)\,d\nu
$$

```c
// heating_helper_progs.c:760-775
    species_sum = interp_fheat((nu - physconst.nu_ion_HI) / physconst.eV_to_Hz, x_e) *
                  physconst.h_p * (nu - physconst.nu_ion_HI) * H_FRAC * (1 - x_e) *
                  HI_ion_crosssec(nu);
    // HeI、HeII 同构，分别乘 HE_FRAC*(1-x_e) 与 HE_FRAC*x_e
    return species_sum * pow(nu / ((astro_params_global->NU_X_THRESH) * physconst.eV_to_Hz),
                             -(astro_params_global->X_RAY_SPEC_INDEX) - 1);
```

$$
\mathcal T_{\rm ion}=\int\Big(\frac{\nu}{\nu_0}\Big)^{-\alpha_X-1}
\sum_i F_i(E,x_e)\,x_i\,\sigma_i(\nu)\,d\nu
$$

`F_i` 是一次光电离产生的二次电离数（`heating_helper_progs.c:783-791`）。

$$
\mathcal T_{\rm Ly\alpha}=\frac{c}{4\pi\nu_\alpha H(z)}
\int\Big(\frac{\nu}{\nu_0}\Big)^{-\alpha_X-1}
\sum_i n^{(i)}_{\rm Ly\alpha}(E,x_e)\,x_i\,\sigma_i(\nu)\,d\nu
$$

```c
// heating_helper_progs.c:859（Ly-α 那一路独有的前因子）
        return result * physconst.c_cms / (4.0 * M_PI) / physconst.nu_Ly_alpha / hubble(zp);
```

三者的区别只在被积函数里的"每个光子贡献什么"：**能量**（$f_{\rm heat}h(\nu-\nu_i)$）、**电离数**（$F_i$）、**Ly-α 光子数**（$n_{\rm Ly\alpha}$）。

### 4.3 频率下限：表格第 4 行在这里落地

$$
\nu_{\min}=\max\Big\{\nu_{\tau=1}\big(z,z'',x_e,\bar\ell_{\rm LW}\big),\;\frac{E_0}{h}\Big\},
\qquad E_0=\texttt{NU\_X\_THRESH}
$$

```c
// SpinTemperatureBox.c:828-837
            if (astro_options_global->USE_MINI_HALOS) {
                lower_int_limit =
                    fmax(nu_tau_one_MINI(zp, zpp_for_evolve_list[R_ct], x_e_ave,
                                         filling_factor_of_HI_zp, log10_Mcrit_LW_ave[R_ct], sc),
                         (astro_params_global->NU_X_THRESH) * physconst.eV_to_Hz);
            } else {
                lower_int_limit = fmax(
                    nu_tau_one(zp, zpp_for_evolve_list[R_ct], x_e_ave, filling_factor_of_HI_zp, sc),
                    (astro_params_global->NU_X_THRESH) * physconst.eV_to_Hz);
            }
```

`log10_Mcrit_LW_ave[R_ct]` 就是 `HaloBox` 的 `log10_Mcrit_MCG_ave`（经 `UpdateXraySourceBox:776` 传进来）。**它不是独立过程，而是 P3 的输入**：LW 转折质量决定分子冷却晕的谱形，进而决定 $\nu_{\tau=1}$。

### 4.4 单位收口

$$
\texttt{xray\_prefactor}=\frac{\texttt{luminosity\_conversion\_factor}}{E_0/h}\,c\,(1+z)^{\alpha_X+3}
$$

```c
// SpinTemperatureBox.c:1119-1121（注释说明了 (1+z)^3 为何在这里而不在恒星 Ly-α 里）
    consts->xray_prefactor =
        luminosity_converstion_factor / ((astro_params_global->NU_X_THRESH) * physconst.eV_to_Hz) *
        physconst.c_cms * pow(1 + zp, astro_params_global->X_RAY_SPEC_INDEX + 3);
```

```c
// SpinTemperatureBox.c:1160-1162、1812-1819
        consts->volunit_inv = pow(physconst.cm_per_Mpc, -3);          // SOURCE_MODEL > 1
                rad.dxheat_dt =
                    dxheat_dt_box[box_ct] * zp_consts.xray_prefactor * zp_consts.volunit_inv;
            rad.dxion_dt =
                dxion_source_dt_box[box_ct] * zp_consts.xray_prefactor * zp_consts.volunit_inv;
```

**谱形不能折成常数**的原因就在这里：$\sigma_i(\nu)$ 随频率剧烈变化，软光子被吸收在源附近、硬光子走很远，所以积分必须按**传播距离 $R_{ct}$** 与**电离度 $x_e$** 分开存——那三张表就是这么来的。

---

## §5 过程四：恒星 Ly-α（回到光子数货币）

### 5.1 物理式

$$
\texttt{dstarlya\_dt}[k]=\sum_{R_{ct}}\Big[
\underbrace{\dot M_\star^{R}(k)\,z_{\rm edge}}_{\texttt{sfr\_term}}\Pi^{R_{ct}}_{\rm Ly\alpha}
+\underbrace{\dot M_\star^{R,\rm mini}(k)\,z_{\rm edge}}_{\texttt{sfr\_term\_mini}}\Pi^{R_{ct},{\rm mini}}_{\rm Ly\alpha}\Big]
$$

```c
// SpinTemperatureBox.c:1713-1720
                    dstarlya_dt_box[box_ct] += sfr_term * dstarlya_dt_prefactor[R_ct] +
                                               sfr_term_mini * starlya_factor_mini;
```

### 5.2 前因子的构造

$$
\Pi^{R_{ct}}_{\rm Ly\alpha}=(1+z')^2\,(1+z'')\,\Sigma_{\rm Lyn}(z''),
\qquad
\Sigma_{\rm Lyn}=\sum_{n=2}^{n_{\max}}f_{\rm rec}(n)\,p_n
$$

```c
// SpinTemperatureBox.c:467-468
        zpp_integrand = (pow(1 + zp, 2) * (1 + zpp));
        dstarlya_dt_prefactor[R_ct] = zpp_integrand * sum_lyn_val;
```

$\Sigma_{\rm Lyn}$（`sum_lyn_val`）是**级联到 Ly-α 的份额**：$n$ 壳层复合的光子中，最终降级成 Ly-α 光子的比例之和。代码注释（`:1115-1118`）说明 $(1+z)^3$ 被有意挪到 `xray_prefactor`，所以这一路只留 $(1+z')^2(1+z'')$。

### 5.3 与 P3 的对照

| | X 射线（P3） | 恒星 Ly-α（P4） |
| :--- | :--- | :--- |
| 源场 | `halo_xray`（能量率） | `halo_sfr`（恒星形成率） |
| SED 怎么用 | **不折**：三张谱表按 $(x_e,R)$ 取 | **折成常数**：$\Pi_{\rm Ly\alpha}$ 一个数 |
| 积分 | $\int L_\nu\,d\nu$（能量） | $\int L_\nu/h\nu\,d\nu$ 在 Ly-α 处（光子数） |

**为什么 X 射线不能折**：吸收截面随频率变，传播与沉积都跟频率有关。电离支与恒星 Ly-α 支能折，因为在这些环节上"一个光子做一件事"，能量多余部分不被跟踪。

---

## §6 调用顺序与耦合点

$$
\texttt{HaloBox}\;\longrightarrow\;\texttt{TsBox}\;(\text{P3},\text{P4})\;\longrightarrow\;\texttt{IonisedBox}\;(\text{P1},\text{P2})
$$

耦合只有两处：

1. **X 射线先电离掉一部分**：`IonisationBox.c:1112` 判据右边的 $(1-x_{\rm HII}^{\rm Xray})$，来自 TsBox 的 `xHII_from_xrays`。
2. **Γ₁₂ 进入复合率**：`splined_recombination_rate(z_eff-1., Γ12)`（`:1277`）。

两者都是**单向**的：TsBox 写、IonisedBox 读；反过来没有通路（同一红移步内）。

### 6.1 循环的层次与方向

上面那些式子分散在**六层循环**里，方向各不相同——顺序不是随意的，有三处是硬约束。

| 层 | 循环体 | 方向 | 为什么是这个方向 | 代码 |
| :-- | :--- | :--- | :--- | :--- |
| 1 | 红移步（最外层，驱动里） | **z 从高到低** | 初值问题：`previous_ionize_box` / `previous_spin_temp` 指"上一格"，只能是更高的红移 | `coeval.py:708, :724-725`（红移表本身降序，`:937`） |
| 2 | 每个 z 内的三个盒子 | `HaloBox` → `XraySourceBox`+`TsBox` → `IonisedBox` | 依赖决定：判据要用 TsBox 的 $x_{\rm HII}^{\rm Xray}$，TsBox 要用 HaloBox 的源场 | `coeval.py:743, :756, :763`（电离在其后） |
| 3 | HaloBox 内两条路 | 先路 A，后路 B | 两个并列的 `if`，不是 `if/else`：两条路都要走 | `HaloBox.c:628, :641` |
| 3a | 路 A：逐晕 | 晕表顺序，**互相独立** | 每朵晕只往格子里 `+=`，彼此不依赖 | `HaloBox.c:629` |
| 3b | 路 B：逐拉格朗日格点 | 格点顺序，**互相独立** | 每格只用自己的 $\delta$ 积分 | `HaloBox.c:642` |
| 4 | IonisationBox：滤波档 | **最大半径 → 最小半径**（`R_index` 从 $n-1$ 降到 0） | 最小档是最后一趟，"置 0 之后不再覆盖"这条规则靠它成立（§2.5） | `IonisationBox.c:1524`（`for (R_ct = n_radii; R_ct--;)`） |
| 5 | TsBox：X 射线回溯档 | **最近 → 最远**（`R_ct = 0` 是半径最小、$z''\approx z'$ 的那一档） | 半径数组按 `R *= R_factor` 递增构造，`R_ct` 与它同序 | `SpinTemperatureBox.c:330-361`；用它的循环在 `:332, :386, :585, :870, :985` |
| 6 | 晕目录那一串（另一条链） | **低 z → 高 z** | 每一步要带上自己的"后代"目录，而后代在**更低**的红移 | `coeval.py:451`（`all_redshifts[::-1]`）、`:473-474`（返回前翻转对齐） |

三点说明：

- **层 1 与层 6 方向相反不是笔误**：源场/电离/自旋温度那一串是初值问题（吃上一格的结果），所以高 z → 低 z；晕目录那一串要的是"后代已知"，所以低 z → 高 z，算完再翻转回统一顺序（`halofield_list[::-1]`，`coeval.py:473-474`）。两者的红移表是**同一张**（降序），只是遍历方向相反。
- **层 4 的方向是可观测的**：正因为从最大半径扫到最小，`R_index == 0` 那一趟才是"最后一趟"，前面档已经置 0 的格子不会在最后被写回中间值。
- **层 3a/3b 与层 5 的顺序不影响结果**：路 A、路 B 只做 `+=`，X 射线那三张表只做求和。顺序只影响"谁先写进去"，不影响最终数——这也是这三处能并行（OpenMP）而无需保证次序的原因。

### 6.2 一条链上"顺序无关"与"顺序相关"的分界

| | 顺序相关 | 顺序无关 |
| :--- | :--- | :--- |
| 例子 | 红移步之间（层 1）、滤波档之间（层 4）、晕目录的代际（层 6） | 逐晕、逐格点、逐回溯档（层 3a/3b/5） |
| 判据 | 有状态：读上一格/上一档写过的东西 | 无状态：只往数组里累加 |
| 能否并行 | 不能（必须串行推进） | 能（OpenMP） |

这条分界线与**执行顺序**无关（一级已不按红移循环分段）：判据只有一条——**看吃不吃上一格的结果**，而不是看"算几次"。

---

## §7 追溯表

| 公式 | 代码落点 |
| :--- | :--- |
| $\tilde n_R=\langle\texttt{n\_ion}\rangle_R$ | `IonisationBox.c:1476-1481` |
| $n_\gamma/n_b=\tilde n_R\,\texttt{mean\_fix}/[\bar\rho_b(1+\delta)]$ | `IonisationBox.c:1053, :1058, :1065` |
| 判据 $\zeta f_{\rm coll}>(1-x^{\rm Xray})(1+n_{\rm rec})$ | `IonisationBox.c:1112-1114` |
| $\zeta=N_{\rm ion}f_{\star,10}f_{{\rm esc},10}$ / 拉格朗日取 1 | `IonisationBox.c:164-165, :170-178` |
| $x_{\rm HI}=\mathrm{clip}\big[1-\zeta f_{\rm coll}-\zeta^{\rm mini}f_{\rm coll}^{\rm mini}-x_{\rm HII}^{\rm Xray}\big]$（仅最小档） | `IonisationBox.c:1155, :1161-1188` |
| $dn_{\rm rec}=\alpha_{\rm B}(z_{\rm eff},\Gamma_{12})\lvert dt/dz\rvert dz\,x_{\rm HII}$ | `IonisationBox.c:1273-1291` |
| $\Gamma_{12}=R\,\gamma_{\rm pref}\,\widetilde{\dot N^{\rm w}}/(1+\delta)$ | `IonisationBox.c:1123-1125` |
| $\gamma_{\rm pref}$ 展开与两支收尾 | `IonisationBox.c:212-222` |
| $\bar L_X(R_k)$ 球壳平均 | `SpinTemperatureBox.c:762-776`（`one_annular_filter`） |
| $\widehat L_X$ 与 $(1+z'')^{-\alpha_X}$ | `SpinTemperatureBox.c:1578, :1676-1677` |
| 三张谱表的被积函数 | `heating_helper_progs.c:755-776 / :778-802 / :804-819` |
| Ly-α 表独有的 $c/(4\pi\nu_\alpha H)$ | `heating_helper_progs.c:859` |
| $\nu_{\min}=\max(\nu_{\tau=1},E_0/h)$ | `SpinTemperatureBox.c:828-837` |
| `xray_prefactor`、`volunit_inv` | `SpinTemperatureBox.c:1119-1121, :1160-1162` |
| `rad.dxheat_dt / dxion_dt / dxlya_dt` | `SpinTemperatureBox.c:1812-1819` |
| $\Pi_{\rm Ly\alpha}=(1+z')^2(1+z'')\Sigma_{\rm Lyn}$ | `SpinTemperatureBox.c:467-468` |
| `dstarlya_dt` 装配 | `SpinTemperatureBox.c:1713-1720` |
| $P_h$（逐晕属性）与落格 | `HaloBox.c:88-90`；`map_mass.c:423-442` |
| $\times 1/V_c$ 成发射率场 | `map_mass.c:357-359, :457-477` |
| `whalo_sfr = n_ion/(t_\star t_H)` | `map_mass.c:341-345` |

---

## §8 边界与坑

1. **两条支不共享货币**：P1/P2/P4 用光子（数或率），P3 用能量。混读会以为"系数丢了一个"。
2. **`n_ion` 不是发射率**：它是累计光子数的体密度；除 $(t_\star t_H)$ 才是率。判据用的是前者，所以能跟无量纲的 1 比。
3. **$\zeta$ 不要重复乘**：拉格朗日源网格下 `ion_eff_factor = 1`，因为网格值里已经含了 $f_\star f_{\rm esc}N_{\rm ion}$。
4. **$\Gamma_{12}$ 的单位是 $10^{-12}\,{\rm s^{-1}}$**（字段名 G12 的来源），比较时不要漏掉这一档。
5. **X 射线的 $(1+z)^3$ 只出现一次**：在 `xray_prefactor` 里，不在恒星 Ly-α 的前因子里（代码注释说明了原因）。
6. **谱表的两个自变量是 $(x_e,R_{ct})$**，不是 $(z,R)$：同一份表按电离度与半径档查，靠 `ival` 在 $x_e$ 方向上线性插值。
7. **`mean_fix` 的绝对值要留一口气**：`get_uhmf_averages` 头上写着 `// WARNING: THESE AVERAGE BOXES ARE WRONG, CHECK THEM`（`HaloBox.c:104`），它只保证条件积分那一支的整体幅值对齐无条件质量函数的积分。

---

## §9 逐步解析（逐式）

> 逐式讲三件事：**符号是什么**、**为什么是这个形状**、**代码里落在哪一步**。编号与小节号一一对应，可与 §0–§5 对照读。

### 9.1 式 (0.2-a) 尺度 R 上的滤波

$$
\tilde n_R[k]=\big\langle \texttt{n\_ion}\big\rangle_R
$$

- **符号**：`n_ion` 是 CIC 落格并除过体元的光子体密度；$\langle\cdot\rangle_R$ 是尺度 $R$ 上的滤波算子；$\tilde n_R$ 是滤波后的密度。
- **为什么滤波**：判据问的是"这一块能不能被电离"，判的是尺度 $R$ 内的**平均**而不是单格值——单格涨落太大，直接判会得到碎裂的斑块。
- **代码**：`prepare_box_for_filtering(halos->n_ion, grid_struct->stars_unfiltered, 1., 0., 1e20)` 先取出未滤波场，再在尺度 $R$ 上滤波成 `stars_filtered`（`IonisationBox.c:1476-1481`）。

### 9.2 式 (0.2-b) 每重子光子数

$$
f_{\rm coll}[k]=\tilde n_R[k]\cdot\frac{1}{\bar\rho_b(1+\delta_k)}\cdot\texttt{mean\_fix\_term}
$$

- **符号**：$\bar\rho_b$ 是平均重子密度（代码写 `RHOcrit * OMb`）；$1+\delta_k$ 是局部密度增强；`mean_fix_term` 是光子守恒重标定（`IonisationBox.c:1021`）。
- **为什么除 $(1+\delta)$**：判据的单位是"每个重子"。密度高的格子里重子更多，同样的光子体密度摊下来每份就更少。
- **为什么还要乘 `mean_fix_term`**：条件积分那一支的整体幅值必须先对齐无条件质量函数的积分，否则判据的绝对位置会系统性偏移。
- **代码**：三行依次是"取滤波场 → 乘重标定 → 除重子密度"（`:1053, :1058, :1065`）。

### 9.3 式 (0.2-c) 判据

$$
f_{\rm coll}\,\zeta_{\rm eff}+f_{\rm coll}^{\rm mini}\,\zeta_{\rm eff}^{\rm mini}
\;\mathbf{>}\;
\big(1-x_{\rm HII}^{\rm Xray}\big)\big(1+n_{\rm rec}\big)
$$

- **符号**：左边两项分别是普通恒星（Pop II）与迷你晕（Pop III）的贡献；右边 $(1-x_{\rm HII}^{\rm Xray})$ 是 X 射线已经电离掉的份额；$(1+n_{\rm rec})$ 是"每个原子电离一次 + 已经发生的复合次数"。
- **为什么左端要乘效率因子**：场里存的是光子数，要换算成"等效电离次数"就得乘 $\zeta$；拉格朗日源网格下 $\zeta=1$，理由见 §9.6。
- **为什么是严格大于**：代码里就是 `>`，恰好相等不算电离。
- **代码**：`IonisationBox.c:1112-1114`。

### 9.4 式 (0.3-a) 球壳平均

$$
\bar L_X(R_k)=\frac{1}{V_{\rm shell}}\int_{R_{\rm in}}^{R_{\rm out}}\texttt{halo\_xray}(z''_k)\,d^3r
$$

- **符号**：$R_{\rm in},R_{\rm out}$ 是这一档的内外半径，$V_{\rm shell}$ 是壳体积，`halo_xray` 是该档历元上的发光率场。
- **为什么在壳里平均而不是把外面的源一起加进来**：外侧的贡献由更外的档负责（环是互不重叠的），每档只算自己这一圈，才不会重复计数。
- **代码**：`one_annular_filter`（`SpinTemperatureBox.c:762-776`）。

### 9.5 式 (0.3-b) 逐档加权累加

$$
\widehat L_X=\frac{\sum_k w_k(1+z''_k)^{-\alpha_X}\bar L_X(R_k)}{\sum_k w_k},
\qquad w_k=\Delta z''_k\frac{dt}{dz''}\Big|_{z''_k}
$$

- **符号**：$w_k$ 是共动时间权重；$(1+z''_k)^{-\alpha_X}$ 是谱的能量红移修正（`xray_R_factor`）；分母 $\sum_j w_j$ 做归一。
- **为什么权重是 $dt/dz''$**：每一档代表的是**一段回溯时间**，不是一段距离——X 射线的累积效应按时间叠加。
- **为什么末尾必须除 $\sum w_k$**：不归一，累加场里就带着"N 档总权重"这个多余因子，量纲也不对。
- **代码**：`SpinTemperatureBox.c:1578`（红移修正）、`:1676-1677`（累加与除法）。

### 9.6 式 (0.3-c) 累加场 → 加热率

$$
\frac{dT_K}{dt}\Big|_X=\widehat L_X\times 10^{38}\times\mathcal T_{\rm heat}[x_e][R_k]
$$

- **符号**：$\mathcal T_{\rm heat}$ 是查表得到的谱积分（§9.20）；$10^{38}$ 是单位还原因子。
- **为什么单独乘 $10^{38}$**：HaloBox 存场时以 $10^{38}\,{\rm erg\,s^{-1}}$ 为单位，纯粹为了让 `float` 装得下（`scaling_relations.c:60-62` 的注释写明），读回来必须还原成物理值。
- **代码**：`SpinTemperatureBox.c:1705-1712`。

### 9.7 式 (0.4-i) 发射率场的定义

$$
\varepsilon[k]=\frac{1}{V_c}\int_{V_k}\varepsilon(\mathbf x)\,d^3x
$$

- **符号**：$\varepsilon(\mathbf x)$ 是连续的发射率（强度量），$\varepsilon[k]$ 是网格值，$V_c$ 是体元。
- **为什么是体元平均而不是点采样**：网格是有限体积的离散化。CIC 只负责"把点的量分给格子"，除体元这一步才把它变成体元平均——两步合起来才等于右边那个积分。
- **代码**：`map_mass.c:357-359`（`cell_vol_inv`）、`:457-477`（逐场相乘）。

### 9.8 式 (0.4-ii) 广延 → 场的流水线

$$
\underbrace{P_h}_{\text{每朵晕}}\xrightarrow{\text{CIC}}\underbrace{\sum_i w_iP_h}_{\text{每格}}\xrightarrow{\times 1/V_c}\underbrace{\varepsilon[k]}_{\text{场}}
$$

- **符号**：$P_h$ 是单朵晕的**总量**（广延量），$w_i$ 是 8 份 CIC 权重（$\sum_iw_i=1$），$\varepsilon[k]$ 是发射率场。
- **为什么不把 $P_h$ 直接放进格子**：格子里要的是**体密度**。少了 $\times1/V_c$，同一个物理场在不同分辨率下数值不同，且无法与密度场相比。
- **代码**：`map_mass.c:423-442`（CIC）、`:459-465`（除体元）。

### 9.9 式 (0.4-iii) 与 (0.4-iv) 两个货币的发射率场

$$
\texttt{whalo\_sfr}[k]=\frac{\texttt{n\_ion}[k]}{t_\star t_H},
\qquad
\texttt{halo\_xray}[k]\;[\,10^{38}\,{\rm erg\,s^{-1}}\cdot V^{-1}]
$$

- **符号**：$t_\star t_H$ 是恒星形成时标（$t_H$ 是哈勃时间），$10^{38}\,{\rm erg\,s^{-1}}$ 是 X 射线那一支的存数单位。
- **为什么 `whalo_sfr` 要单独派生**：Γ₁₂ 是速率过程，需要"每秒"的量；而判据要的是累计数。同一个物理过程，两个下游要两种口径，所以派生而不是覆盖。
- **代码**：`map_mass.c:341-345`（派生率）、`:462`（X 射线场除体元）。

### 9.10 式 (2.1-i) 判据的物理形式

$$
\underbrace{\frac{n_\gamma}{n_b}}_{\text{每重子光子数}}>\underbrace{1}_{\text{电离一次}}+\underbrace{n_{\rm rec}}_{\text{累计复合/重子}}
$$

- **符号**：$n_\gamma/n_b$ 是每重子摊到的电离光子数；$n_{\rm rec}$ 是每重子累计的复合次数。
- **为什么右边是 $1+n_{\rm rec}$**：每个中性氢原子至少要一个光子；已经复合回去的还要再电离一次，所以复合次数加进来。
- **为什么两边都无量纲**：电离只数光子——超过 13.6 eV 就恰好电离一个原子，多余能量不被跟踪，所以不必出现频率与能量。

### 9.11 式 (2.1-ii) 判据的代码形式

$$
\zeta_{\rm eff}\frac{n_\gamma}{n_b}+\zeta_{\rm eff}^{\rm mini}\frac{n_\gamma^{\rm mini}}{n_b}
>\big(1-x_{\rm HII}^{\rm Xray}\big)\big(1+n_{\rm rec}\big)
$$

- **符号**：$\zeta_{\rm eff}$ 与 $\zeta_{\rm eff}^{\rm mini}$ 见 §9.13；$x_{\rm HII}^{\rm Xray}$ 由 TsBox 传入。
- **为什么左边分成两项**：普通恒星与迷你晕的谱形与效率不同，代码里也是两支场分别滤波、分别乘效率后相加。
- **为什么右边写成乘积**：$(1-x_{\rm HII}^{\rm Xray})$ 是"还剩多少中性"，$(1+n_{\rm rec})$ 是"每个中性需要几次电离"——要的是总量，所以相乘。

### 9.12 式 (2.2) 每重子光子数

$$
\frac{n_\gamma}{n_b}=\frac{\langle \texttt{n\_ion}\rangle_R}{\bar\rho_b(1+\delta)}\times\texttt{mean\_fix\_term}
$$

- **符号**：见 §9.2；分子带滤波记号，因为判据按尺度 $R$ 逐档进行。
- **为什么分子写滤波后的值**：同一个场在更大尺度上平均后，"够不够电离"的结论会变——档越小越难达标，部分电离只出现在最内档。
- **代码**：`IonisationBox.c:1053, :1058, :1065`。

### 9.13 式 (2.3) 效率因子 $\zeta$ 的两支

$$
\zeta=N_{\rm ion}^{\rm II}f_{\star,10}f_{{\rm esc},10},
\qquad
\zeta^{\rm mini}=N_{\rm ion}^{\rm III}f_{\star,7}f_{{\rm esc},7}
$$

- **符号**：$N_{\rm ion}$ 是每恒星重子产生的电离光子数（用户的 `POP2_ION` / `POP3_ION`），$f_{\star,10}$ 与 $f_{{\rm esc},10}$ 是 $10^{10}M_\odot$ 处的标度值。
- **为什么叫"全局效率"**：它只取标度关系的**归一化点**，不含质量依赖——质量依赖已经在源场里逐晕算过了。
- **为什么拉格朗日源网格下取 1**：那时 `n_ion` 已含 $f_\star f_{\rm esc}N_{\rm ion}$，再乘一遍就重复计数（`IonisationBox.c:170-178` 的注释就是这么写的）。

### 9.14 式 (2.4) 复合数

$$
dn_{\rm rec}=\alpha_{\rm B}\big(z_{\rm eff},\Gamma_{12}\big)\Big|\frac{dt}{dz}\Big|dz\,x_{\rm HII},
\qquad
z_{\rm eff}=(1+\delta)^{1/3}(1+z)-1
$$

- **符号**：$\alpha_{\rm B}$ 是 B 型复合系数（查表得到）；$|dt/dz|\,dz$ 是把红移步长换算成时间步长；$x_{\rm HII}$ 只有电离的部分才复合。
- **为什么用 $z_{\rm eff}$ 而不是 $z$**：格子里的密度比平均高，局部的复合速率相应更快；$(1+\delta)^{1/3}$ 就是把密度增强折算成"等效更高的红移"。
- **为什么 $\alpha_{\rm B}$ 还要吃 $\Gamma_{12}$**：复合系数依赖气体温度，而温度受局部光致电离背景影响——这就是 §9.18 那条通路的具体形式。
- **为什么写 `cumulative_`**：复合是历史积分，每一步的结果要累加到前一步上（`previous_ionize_box->cumulative_recombinations`）。

### 9.15 式 (2.5) 部分电离

$$
x_{\rm HI}=\mathrm{clip}\Big[1-\zeta f_{\rm coll}-\zeta^{\rm mini}f_{\rm coll}^{\rm mini}-x_{\rm HII}^{\rm Xray},\ 0,\ 1\Big],
\qquad
x_{\rm HII}=1-x_{\rm HI}
$$

- **符号**：$f_{\rm coll}$ 就是 §9.12 那个"每重子光子数"；$x_{\rm HII}^{\rm Xray}$ 是 TsBox 传来的、按当前尺度滤波后的电子分数（`:1098`）。
- **为什么写成 $1-\cdots$ 而不是直接写 $x_{\rm HII}$**：代码往 `neutral_fraction` 里存的是**中性分数**，所以先算"还剩多少中性"，夹紧后再存；写成 $x_{\rm HII}$ 只是为了跟判据左边同名好读。
- **为什么只有最小档写这个值**：更小尺度对应单个电离泡，泡壁外还有中性氢，"半电离"只在那一档说得通；更大尺度上是非判断足够。
- **为什么全电离的格子不会被改回来**：`else if` 要求 `neutral_fraction > TINY`，置 0 之后后面的档不再覆盖——效果等价于"取各档中最电离的结论"，但不是 `max`。

### 9.16 式 (3.1) $\Gamma_{12}$ 的物理式

$$
\Gamma_{12}=R_k\cdot\frac{\gamma_{\rm pref}}{1+\delta_k}\cdot\widetilde{\dot N^{\rm w}}[k]
$$

- **符号**：$\widetilde{\dot N^{\rm w}}$ 是 $f_{\rm esc}$ 加权 SFR 场按尺度 $R_k$ 滤波后的值（逃逸出来的电离光子**率**密度）；$\gamma_{\rm pref}$ 见 §9.17。
- **为什么乘 $R_k$**：光致电离率由"能被吸收的光子"贡献，而一个尺度 $R_k$ 上可利用的光子数正比于该尺度（路径长度）。
- **为什么除 $(1+\delta)$**：与判据同样的理由——要换成每重子的口径。
- **为什么用率而不是数**：$\Gamma_{12}$ 是"每秒每原子被电离几次"，是速率量；用累计数会差一个时标。

### 9.17 式 (3.2) 前因子的完整展开

$$
\gamma_{\rm pref}=(1+z)^2\cdot\frac{\rm cm}{\rm Mpc}\cdot\sigma_{\rm HI}\cdot
\frac{\alpha_{\rm UVB}}{\alpha_{\rm UVB}+2.75}\cdot N_{b0}\cdot\zeta_{\rm eff}\times10^{12}
$$

- **符号**：$\sigma_{\rm HI}$ 是 Lyman 极限处的电离截面；$\alpha_{\rm UVB}$ 是紫外背景谱指数；$N_{b0}$ 是今天的重子数密度；$\zeta_{\rm eff}$ 见 §9.13。
- **逐因子的来处**：$(1+z)^2$ 同时承担"共动体积变小"与"路径变长"；$\alpha_{\rm UVB}/(\alpha_{\rm UVB}+2.75)$ 是幂律 SED 在 $\nu>\nu_{\rm LL}$ 上积分出来的谱形因子（分母那个 2.75 就是剖面指数与原点的关系）；$10^{12}$ 是把单位换成 $10^{-12}\,{\rm s^{-1}}$，字段名 `G12` 由此而来。
- **代码**：`IonisationBox.c:212-215`。

### 9.18 式 (3.4) $\Gamma_{12}$ 的下游

$$
\Gamma_{12}\longrightarrow\alpha_{\rm B}(z_{\rm eff},\Gamma_{12})\longrightarrow n_{\rm rec}\longrightarrow\text{判据}
$$

- **符号**：链条四环与 §9.14 的式子对应，$\Gamma_{12}$ 只出现在 $\alpha_{\rm B}$ 的自变量里。
- **为什么是单向的**：TsBox 先算、IonisedBox 后读，同一红移步内没有反过来的通路；所以它是"上一格给这一格"的输入，不是反馈环。
- **代码**：`:1277`（`splined_recombination_rate(z_eff - 1., ...)`）。

### 9.19 式 (4.1) 源：逐档回溯累加

$$
\bar L_X(R_k)=\frac{1}{V_{\rm shell}}\int_{R_{\rm in}}^{R_{\rm out}}\texttt{halo\_xray}(z''_k)\,d^3r,
\qquad
\widehat L_X=\sum_k\frac{w_k(1+z''_k)^{-\alpha_X}}{\sum_j w_j}\bar L_X(R_k)
$$

- **符号**：同一个 $R_k$ 同时充当三个角色——回溯距离、平均尺度、以及（经 $\chi+R_k\mapsto z''_k$）该档的历元。
- **为什么不能一次算完**：远处的源要用"更早的历元"上的源场，而源场是逐步算出来的；所以历史必须逐档回溯、逐档取源。
- **为什么每档都要重装常数**：`set_scaling_constants(zpp, ...)` 在档循环里被调（`SpinTemperatureBox.c:1580`）——这一档的 $t_H$、生长因子、前因子都按 $z''_k$ 取。

### 9.20 式 (4.2) 三张谱积分表

$$
\mathcal T_{\rm heat}=\int_{\nu_{\min}}^{\nu_{\max}}\Big(\frac{\nu}{\nu_0}\Big)^{-\alpha_X-1}
\sum_i f^{(i)}_{\rm heat}(E,x_e)\,h(\nu-\nu_i)\,x_i\,\sigma_i(\nu)\,d\nu
$$

- **符号**：$(\nu/\nu_0)^{-\alpha_X-1}$ 是幂律 SED（按 $d\nu$ 积分，故指数比 $-\alpha_X$ 多一个 $-1$）；$f^{(i)}_{\rm heat}$ 是**返回给加热的能量份额**（二维表，变量是光电子能量与 $x_e$，不含初级光电离损失）；$h(\nu-\nu_i)$ 是光电子超出电离阈的多余能；$x_i\sigma_i(\nu)$ 是三种原子的丰度与截面（HI、HeI 用 $1-x_e$，HeII 用 $x_e$）。
- **为什么三条式子的被积函数不同、结构却一样**：三张表是**同一次频率积分**，只是"每个被吸收的光子贡献什么"不同——能量、二次电离数 $F_i$、或 Ly-α 光子数 $n_{\rm Ly\alpha}$。
- **为什么 Ly-α 那条多一个前因子**：$\dfrac{c}{4\pi\nu_\alpha H(z)}$ 把"注入率"换成可用的 Ly-α 背景强度（`heating_helper_progs.c:859`）。
- **为什么必须存成表**：$\sigma_i(\nu)$ 随频率剧变，软光子被吸收在近处、硬光子走很远，所以积分结果按 $(x_e,R_{ct})$ 分开存，而不是折成一个常数。

### 9.21 式 (4.3) 频率下限

$$
\nu_{\min}=\max\Big\{\nu_{\tau=1}\big(z,z'',x_e,\bar\ell_{\rm LW}\big),\;\frac{E_0}{h}\Big\}
$$

- **符号**：$\nu_{\tau=1}$ 是光深为 1 的频率（比它更软的已经被吸收干净）；$E_0=$ `NU_X_THRESH` 是宿主自吸收的低频阈。
- **为什么取 max**：两个下限各有来源，取更严的那个才不漏也不虚算。
- **为什么 $\nu_{\tau=1}$ 里带 $\bar\ell_{\rm LW}$**：IGM 的中性氢柱密度取决于 LW 转折质量决定的分子冷却晕丰度——`log10_Mcrit_LW_ave[R_ct]` 正是表格第 4 行那个字段经 `UpdateXraySourceBox:776` 传进来的。

### 9.22 式 (4.4) 单位收口

$$
\texttt{xray\_prefactor}=\frac{\texttt{luminosity\_conversion\_factor}}{E_0/h}\,c\,(1+z)^{\alpha_X+3}
$$

- **符号**：`luminosity_conversion_factor` 是把**带内总 $L_X$** 换成 SED 归一系数的倒数（$\alpha_X=1$ 时是 $1/[E_0\ln(E_{\max}/E_0)]$，否则是幂律差的倒数，`SpinTemperatureBox.c:1094-1106`）；$E_0/h$ 给出频率尺度；$c$ 把频率积分换成空间频率；$(1+z)^{\alpha_X+3}$ 承担红移对能量与频率的双重搬运。
- **为什么 $(1+z)^3$ 在这里而不在恒星 Ly-α 里**：代码注释说明是刻意的（`:1115-1118`），避免同一因子在两支里各出现一次而对不上。
- **最后一步**：乘 `volunit_inv = cm_per_Mpc^{-3}` 把 Mpc$^{-3}$ 换成 cm$^{-3}$，得到 `rad.dxheat_dt / dxion_dt / dxlya_dt`（`:1812-1819`）。

### 9.23 式 (5.1) 恒星 Ly-α 的装配

$$
\texttt{dstarlya\_dt}[k]=\sum_{R_{ct}}\Big[
\dot M_\star^{R}(k)\,z_{\rm edge}\,\Pi^{R_{ct}}_{\rm Ly\alpha}
+\dot M_\star^{R,\rm mini}(k)\,z_{\rm edge}\,\Pi^{R_{ct},{\rm mini}}_{\rm Ly\alpha}\Big]
$$

- **符号**：$\dot M_\star^{R}$ 是按尺度 $R$ 滤波后的恒星形成率；$z_{\rm edge}$ 是该档的权重（`z_edge_factor`）；$\Pi$ 是前因子（§9.24）。
- **为什么这里用的是 SFR 而不是 `halo_xray`**：恒星 Ly-α 来自恒星自身的紫外连续谱，与 X 射线是同一批星的**两个不同频段**，代码里也是两张源场（`filtered_sfr` 与 `filtered_xray`）。
- **为什么也要逐档累加**：Ly-α 在 IGM 里同样要走一段距离才被吸收，历史结构与 X 射线那一支一致。

### 9.24 式 (5.2) 前因子的构造

$$
\Pi^{R_{ct}}_{\rm Ly\alpha}=(1+z')^2\,(1+z'')\,\Sigma_{\rm Lyn}(z''),
\qquad
\Sigma_{\rm Lyn}=\sum_{n=2}^{n_{\max}}f_{\rm rec}(n)\,p_n
$$

- **符号**：$z'$ 是当前历元，$z''$ 是这一档的源历元；$\Sigma_{\rm Lyn}$ 是**级联到 Ly-α 的份额**——$f_{\rm rec}(n)$ 是复合到 $n$ 能级的份额，$p_n$ 是从 $n$ 能级出发最终产生一个 Ly-α 光子的概率，逐壳层求和。
- **为什么只有 $(1+z')^2(1+z'')$**：$(1+z)^3$ 已被挪到 `xray_prefactor`（§9.22），这里不再重复。
- **代码**：`SpinTemperatureBox.c:467-468`（`zpp_integrand` 与 `sum_lyn_val`）。
