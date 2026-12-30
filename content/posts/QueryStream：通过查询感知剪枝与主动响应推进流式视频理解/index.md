---
title: QueryStream：通过查询感知剪枝与主动响应推进流式视频理解
date: 2026-12-29T06:30:39.320Z
categories:
  - 论文笔记
tags:
  - 论文阅读
  - 多模态
  - 视频分析
  - 推理效率
  - 长上下文
---

{{< katex >}}

ICLR2026
![](images/e0bf3ef37a59e026cf1f2b15.png)
### 摘要
在线观视频场景对实时交互日益增长的需求，催生了对新一类高效流式视频理解模型的需求。然而，现有方法往往依赖于一种与查询无关的“变化即重要”假设，将视觉动态与语义相关性混为一谈，导致计算冗余和响应时机不当。为此，我们提出了 QueryStream，这是一种将查询感知融入视频处理与响应调度核心环节的新型框架。QueryStream 包含两个协同工作的组件：（1）查询感知差分剪枝（QDP），一种通过联合评估与查询的语义相关性以及相对于动态平滑历史的新颖性来筛选令牌流的策略；（2）相关性触发主动响应（RTAR），一种基于较高的查询相关性和较高的信息密度来安排响应的双门控机制。作为一种轻量级、无需训练的模块，QueryStream 在适度剪枝的情况下，在 StreamingBench 和 OVO-Bench 等基准测试上达到最先进的性能；在剪除超过 70% 的视觉令牌后，其性能仍与使用全部令牌的基线模型相当。值得注意的是，我们的剪枝机制还可泛化到离线任务，作为上下文去噪模块，提升长视频理解效果。本研究不仅揭示了视频流相对于用户意图存在大量语义冗余，也为高效、稳健的在线视频理解确立了一个前景广阔的意图驱动方向。代码见：https://github.com/Zhangkr2003/QueryStream

### 动机
流式视频数据量巨大且存在固有的时间冗余，使得穷尽式逐帧处理在计算上难以承受，并导致无法接受的响应延迟。先前的工作大致可以分成 被动 和 主动 两类。
- 被动类：聚焦于应对查询的memory管理，但是最终还是需要一个user prompt才能触发一次response
- 主动类：依赖经过大量训练的专用模块来安排响应，这往往会损害其计算效率和响应准确性。

先前有些工作认为 “场景变化是重要的”，从而剪枝了不变场景下的冗余token，但是 场景变化并不意味着新画面和用户的查询在语义上是相关的，它可能会被视觉上显著但语义上无关的变化（例如场景突然切换，或与查询无关的角色采取行动）错误触发，同时漏掉短暂或视觉上不明显的真正相关事件。视觉显著性与查询特定重要性之间的这种脱节会导致响应不准确和计算浪费

### 方法
![](images/0081aa1b538a677d10d67e3c.png)
#### Token剪枝
Token剪枝发生在Tokenizer和RoPE之后，第一层Forward之前
输入一个视频流 \(V=\{f_1,...,f_T\}\) 和用户查询 \(Q\)，首先使用OpenCLIP提取出每个视频帧的每个patch的特征 \(\varepsilon(f_t)=\{v^1_t,...,v^N_t\}\) 和用户查询的Embedding \(q=\varepsilon(Q)\)，然后进行语义和Novelty的双重过滤：
- 语义过滤：对于某一帧的所有patch，都计算一下其特征和\(q\)的余弦相似度，然后计算出来整帧的平均值，当作阈值\(\tau_{sem}=\frac{1}{N}\sum_{j=1}^{N}sim(q,v_t^j)\)，则语义过滤的Mask \(M_{sem}\) 就是$$M_{sem}(t,i)=\mathbb{I}(sim(q,v^i_t)>\frac1N\sum_{j=1}^Nsim(q,v^j_t)$$
- Novelty过滤：对于每个patch的位置，维护一个DSH（dynamically smoothed history）\(\bar{v}^i_{dsh}\)，计算方法如下$$\bar{v}^i_{dsh,t}=\alpha \times v^i_{t}+(1-\alpha)\times\bar{v}^i_{dsh,t-1}$$
其中 \(\alpha \in [0,1]\)，并指定一个阈值 \(\tau_{temp}\)，则Novelty过滤的Mask \(M_{temp}\) 就是： $$M_{temp}(t,j)=\mathbb{I}(sim(v^i_t,\bar{v}^i_{dsh,t-1})<\tau_{temp})$$
当且仅当一个patch上面两个过滤都通过了，才保留下来$$M_{QDP}(t,j)=M_{sem}(t,j) \bigwedge M_{temp}(t,j)$$
Token的ROPE会被保留，不处理
#### 主动Response
作者提出了RTAP（Relevance-Triggered Active Response）来解决主动Response的问题，作者定义触发RTAP需要同时满足相关和有新信息，RTAP是帧级别，而不是patch级别的
##### 相关门
避免模型对于视频中和用户查询不相关的信息触发response，预先定义一个阈值\(\tau_{rel}\)，定义其Mask为\(R_t=\mathbb{I}(sim(q,\bar{v}_t)>\tau_{rel})\)
##### 稠密门
确保模型在获取新信息的时候才给出response，预先定义一个阈值\(\tau_{den}\)，定义其Mask为\(D_t=\mathbb{I}(\frac1N\sum_{i=1}^NM_{QDP}(t,i)>\tau_{den})\)

当且仅当上面两个门都过了，才让模型response $$T_t=R_t \bigwedge D_t$$
### 实验
- 数据集：
	- 在线：StreamingBench、OVO-Bench
	- 离线：Video-MME、LongVideoBench
- Baseline：TimeChat-Online、Flash-VStream、VideoLLM-online、Dispider、Qwen2.5VL-7B

> 我们的 QueryStream 模型通过将 TimeChat-Online-7B 中与查询无关的剪枝模块替换为我们提出的查询感知机制来实现。此外，为了评估剪枝策略的零样本泛化能力，我们还将 QDP 模块集成到基础模型 Qwen2.5VL-7B 中。对于支撑剪枝决策的特征提取，我们采用公开可用的 OpenCLIP-ViT-L/14（Cherti et al., 2023）作为轻量级视觉语言编码器 E。DSH 平滑因子设为 α = 0.1。时间新颖性（τtemp）、相关性（τrel）和密度（τden）的阈值根据一个小型留出验证集确定（见附录 A.6），并在所有实验中保持一致。除非另有说明，我们的模型以 1 FPS 处理视频流。值得注意的是，QueryStream 无需额外微调；所有结果均以零样本、即插即用的方式取得，凸显了其适应性和易于集成的特点。所有实验均在单张 NVIDIA 80 GB A800 GPU 上进行。

![](images/800cfedd661dca79374ccf8f.png)
![](images/e633b8a567c1f0328e239c41.png)
![](images/a6ac538975f407369c3ba1d4.png)
### 相关笔记

<!-- 使用 笔记名 链接相关论文或概念。 -->
