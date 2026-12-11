# 관련 연구

2026-12-11에 검색으로 **존재와 요지만** 확인한 목록입니다. 본문은 읽지 않았습니다. 연구를 시작하면 직접 읽고, 여기 적힌 요지가 맞는지 고쳐 적습니다. 체계적인 문헌 조사가 아니므로 "찾지 못했다"는 "없다"가 아닙니다.

## 얽힘이라는 현상

| 연구 | 요지 (검색 결과 기준) | 이 연구에 쓰는 곳 |
|---|---|---|
| NK 모형 (Kauffman; Weinberger 1991, 1996) | 부품 N개가 각각 다른 K개에 얽힌 탐색 문제. K=0이면 봉우리가 하나. K≥2이면 전체 최적을 찾는 것이 NP-완전이고, 국소 최적을 찾는 것도 어렵다는 결과가 있다 | 얽힘의 "구조" 측정이 K에 해당. K가 다른 두 측정을 설명하는지가 가설 |
| Simon (1962), The Architecture of Complexity | 준분해 가능성: 얽힘이 거의 블록 대각 행렬로 정리되는 구조 | 낮은 얽힘의 정의 |
| Baldwin & Clark (2000), Design Rules | 블록 사이의 약속(설계 규칙)을 지키는 한 블록 안은 나중에 바꿀 수 있다. 얽힘을 그리는 도구가 설계 구조 행렬 | 부품 사이의 인터페이스를 먼저 고정하는 것 |
| Clarkson, Simons, Eckert (2004), Predicting change propagation in complex design | 헬리콥터 설계에서 한 곳의 변경이 퍼질 위험을 예측하는 모형 | 얽힘 지도의 선례 |
| 기능 상호작용 문제 (통신, 소프트웨어 제품군) | 기능 둘을 합치면 한쪽이나 양쪽의 동작이 바뀌는 문제. 가능한 상호작용의 수는 기능 수에 지수적. 2014년 Dagstuhl 세미나는 해결과 거리가 멀다고 적음 | "하나를 넣으면 다른 것이 깨진다"의 소프트웨어 쪽 이름 |
| Kuhn, Wallace, Gallo (2004), Software Fault Interactions and Implications for Software Testing | 결함은 대부분 변수 한두 개의 조합에서 나고, 관찰된 최대는 6개. 몇 개씩의 조합을 모두 덮으면 전수 시험에 가깝다 | 필요한 시험의 수가 어휘에 따라 어떻게 늘어나는가 |

확인이 필요한 기억: 부품들의 값을 최종 결과에 함께 맞추면 서로의 오차를 메운다는 것은 수문 모형의 등결과성(equifinality), 기후 모형 조율의 상쇄 오차로 다뤄진 것으로 기억합니다. 검색으로 확인하지 않았습니다. 핵심 실험(3단계)의 가장 가까운 선행 연구일 수 있으니 먼저 찾아봅니다.

## 여러 행위자의 협응

| 연구 | 요지 | 쓰는 곳 |
|---|---|---|
| Guestrin, Koller, Parr (2001), Multiagent Planning with Factored MDPs | 팀의 가치를 누가 누구와 얽히는가의 그래프로 쪼갠다. 비용은 행위자 수가 아니라 그래프의 폭에 지수적 | 선수 사이의 협응을 어떻게 만드는가 (D3) |
| MacAlpine & Stone (2018), Overlapping Layered Learning | 로봇 축구에서 행동을 따로 배운 뒤 영향이 겹치는 이음매만 다시 배운다. 19개 행동을 쌓은 팀이 RoboCup 2014 3D 시뮬레이션에서 무패 우승 | 부품을 쌓는 절차의 후보 (D6) |

## 같은 제품, 같은 꼴의 문제

| 연구 | 요지 | 쓰는 곳 |
|---|---|---|
| Seidl 등 (2018), Bhostgusters | 농구 작전을 스타일러스로 그리면 모방 학습으로 만든 수비가 실시간으로 반응한다 | 가장 가까운 선행 제품. 수비를 학습으로 만드는 후보 (D9) |
| Le, Carr, Yue, Lucey (2017), Data-Driven Ghosting using Deep Imitation Learning | 축구 수비수가 평균적인 팀이라면 어떻게 움직였을지를 모방 학습으로 만든다 | 같음 |
| Le, Yue, Carr, Lucey (2017), Coordinated Multi-Agent Imitation Learning | 협응의 숨은 구조와 선수별 정책을 함께 배운다 | D3 |
| Simulating Defensive Trajectories in American Football (2021, Frontiers in Sports and Active Living) | 미식축구 수비의 리그 평균 움직임을 만든다 | 미식축구 쪽의 고스팅 |
| Montali 등 (2023), The Waymo Open Sim Agents Challenge | 교통 시뮬레이션 행위자의 사실성을 재는 공개 지표 | 사실성의 지표 |
| Zhong 등 (2022), Guided Conditional Diffusion for Controllable Traffic Simulation | 사실성과 제어 가능성을 함께 잰다 | 사실성과 의도 충실도를 함께 재는 선례 |

## 사실성과 의도 충실도의 관계

| 연구 | 요지 | 쓰는 곳 |
|---|---|---|
| Bareinboim, Correa, Ibeling, Icard, On Pearl's Hierarchy and the Foundations of Causal Inference | 인과 위계 정리: 관찰 자료만으로는 개입의 결과가 거의 언제나 정해지지 않는다 | 데이터에 맞추는 것만으로는 의도 충실도가 나오지 않는다는 주장의 근거 |

## 찾지 못한 것

- 엔진을 만드는 방식별로 얽힘이 어휘의 크기에 따라 어떻게 늘어나는지를 잰 연구.
- 코치가 그린 작전에 대해 "의도대로인가"를 개입 시험으로 명세한 연구. Bhostgusters는 수비의 사실성에 초점이 있는 것으로 보입니다 (본문 미확인).

## 출처

- https://en.wikipedia.org/wiki/NK_model
- https://arxiv.org/pdf/1308.5094
- https://faculty.wharton.upenn.edu/wp-content/uploads/2004/09/Modularity-and-Innovation.pdf
- https://oro.open.ac.uk/18626
- https://en.wikipedia.org/wiki/Feature_interaction_problem
- https://dagstuhl.de/14281
- https://csrc.nist.gov/pubs/journal/2004/06/software-fault-interactions-and-implications-for-s/final
- https://proceedings.neurips.cc/paper/2001/hash/7af6266cc52234b5aa339b16695f7fc4-Abstract.html
- https://www.cs.utexas.edu/~pstone/Papers/bib2html/b2hd-AIJ18-MacAlpine.html
- https://www.sloansportsconference.com/research-papers/bhostgusters-realtime-interactive-play-sketching-with-synthesized-nba-defenses
- https://arxiv.org/pdf/1703.03121
- https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8353517/
- https://arxiv.org/pdf/2305.12032
- https://arxiv.org/pdf/2210.17366
- https://ftp.cs.ucla.edu/pub/stat_ser/bareinboim-etal-ch27-acm-2021.pdf
