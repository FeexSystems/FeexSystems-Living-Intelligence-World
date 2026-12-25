# HALOps — High-performance Accelerated LLM Operators — Inference Deployment Dossier

**Repo:** https://github.com/PaddlePaddle/HALOps · **Commit mined:** shallow clone of `main` (version `0.2.0`, pyproject) · **License:** Apache-2.0 (`LICENSE`, PaddlePaddle Authors 2026)

## What it actually is (verified)

Despite sitting under the `PaddlePaddle/` GitHub org, **HALOps is not a vision repo, not a serving framework, and not part of the PaddlePaddle/PaddlePaddle Python framework**. Per `README.md:10` it is *"High-performance Accelerated LLM Operator*s"* — a **CUDA operator/kernel library for large language model inference**, developed by the PaddlePaddle **ERNIE** team (`README.md:20`). It targets NVIDIA **SM100 (Blackwell)** GPUs exclusively, built on CUTLASS/CuTe (`README.md:26,122`), using tcgen05, TMEM, TMA, Programmatic Dependent Launch (PDL), multi-stream overlap, and MegaKernels to keep compute/memory/communication saturated for high-throughput, low-latency LLM serving.

**Relation to PaddlePaddle**: organizational/provenance only. `pyproject.toml` runtime deps are `torch>=2.13.0`, `apache-tvm-ffi`, `nvidia-cutlass-dsl[cu13]`, `cuda-bindings`, `nvidia-cuda-nvcc` — **no `paddlepaddle`/`paddle` dependency**. It is a PyTorch C++/CUDA extension (`halops.halops_kernel`, built via `torch.utils.cpp_extension.CUDAExtension` in `setup.py`) almost certainly consumed by PaddlePaddle's own inference stack (ERNIE serving). Nothing in the repo serves requests or loads models end-to-end.

## License

**Apache-2.0** — permissive, no copyleft, no network-use clause. Safe to link/call from any stack including the FeexSystems SaaS. CUTLASS/CuTe are BSD-3-Clause.

## Role in a vision/inference pipeline

**None directly.** HALOps has zero vision/CV operators — every module is an LLM-serving hot path: attention (GQA prefill/decode, MLA), grouped/batched GEMM with FP8/FP4 quantization, MoE kernels, and fused quantization/normalization epilogues. Its only plausible role in a "vision stage" pipeline is indirect: it accelerates the *LLM side* of a multimodal pipeline (e.g., a VLM that consumes OCR/detection outputs) — and only on SM100 hardware.

## Architecture

### Build

- `setup.py` compiles `csrc/kernel/**/*.cu` (26 `.cu` files) + `csrc/common/cpp_extensions.cc` into extension module **`halops.halops_kernel`** (`setup.py:80-121`), with hard-coded `-gencode arch=compute_100f,code=sm_100f` (`setup.py:60-61`) — **SM100-only, no PTX fallback**.
- `3rdparty/cutlass` is a git submodule auto-fetched at build (`setup.py:36-44`).
- `dsl/moe/fused_latent_moe/` — CuTe-DSL (Python) kernel implementations (`compiler.py`, `heuristics.py`, `kernels/`, `launch.py`, `packing.py`, `runtime.py`, `tma.py`, `workspace.py`) for fused latent MoE; the rest of the kernels are handwritten CUDA/CUTLASS.

### Python package layout (`halops/__init__.py`)

`halops/__init__.py:19,27` lazily exposes six subpackages via `__getattr__`:

| Subpackage | Dir | Contents (all torch.Tensor in/out, CUDA only) |
|---|---|---|
| `gemm` | `halops/gemm/` | `dense_gemm.py`, `batch_gemm.py`, `group_masked_gemm.py`, `group_contiguous_gemm.py`, `group_wise_quant.py`, `fused_swiglu_quant.py`, `low_latency_mma_gemm.py`, `rms_norm_quant.py`, `prefill_permute_to_masked_gemm.py`, `sigmoid_gate_mul_group_quant.py` |
| `attention` | `halops/attention/` | `decoder_attention.py` (paged-KV GQA decode, BF16 or block-wise FP8 KV cache, MTP), `encoder_attention.py`, `write_cache_kv_{decoder,encoder}.py`, `get_qk_token.py` |
| `mla` | `halops/mla/` | `mla_attention.py` (DSV4 MLA decode/verify **MegaKernel**), `mla_attention_plan.py`, `prefill_pair_mla.py`, `decode_pair_mla.py`, `wide_sparse_mla.py` (HCA+SWA sparse MLA), `mla_output_proj.py`, `mla_workspace.py`, `vha_postmix_quant.py` |
| `moe` | `halops/moe/` | `fused_latent_moe.py`, `mega_ll_moe.py` (MegaKernel MoE), `_fused_latent_moe_utils.py`, `mega_ll_moe_utils.py` |
| `indexer` | `halops/indexer/` | `mqa_logits_fused_topk.py` + `kernels/` (fused MQA logits + top-k, for sparse-attention indexers like DeepSeek V3.2) |
| `mhc` | `halops/mhc/` | `megallmhc.py`, `fused_all_reduce_mhc.py`, `fused_hc_head.py`, `mhc_post_hc_mean.py` (mHC = multi-head config? mixed-precision head-composition ops for low-concurrency decode) |

Every wrapper is a thin signature/validation layer over `halops.halops_kernel.*` C++ bindings, e.g. `halops/gemm/dense_gemm.py:21` `import halops.halops_kernel as halops_kernel`, and most functions return `None` — results are **written in-place into caller-allocated `output` tensors**.

### "Inference pipeline" — there isn't one

There is no model loader, no tokenizer, no scheduler, no HTTP/gRPC server, no deployment config. What exists is `benchmark/` — a kernel-level benchmark harness (`benchmark/benchmark.py`) that runs identical case sets across backends (halops vs FlashAttention/FlashInfer/DeepGEMM/SGLang/cuDNN per YAML `backends` list) and emits CSV + Markdown reports (`benchmark/README.md`). Configs live in `benchmark/configs/{attention,gemm,moe}/*.yaml` and `benchmark/ci_configs/`. This is the only "pipeline" in the repo: benchmark → CSV/report.

## Integration contract

**Python API** — all functions take/return `torch.Tensor` on CUDA, BF16/FP8/FP4 dtypes:

```python
from halops import dense_gemm, group_wise_quant, decoder_attention, mega_ll_moe, mla_attention
```

Representative signatures (verified):

- `halops/gemm/dense_gemm.py:44` — `dense_gemm(input, weight, sfa, sfb, output, bias=None, alpha=None, sm_count=-1, mode="w8a8-mxfp8", use_pdl=True, epilogue=EpilogueOp.Identity, output_sf=None, situ_beta=4.0, situ_linear_beta=25.0) -> None`
  - `mode` ∈ `"w8a8-mxfp8"` (FP8 block-scaled), `"w4a4-mxfp4"`, `"w4a4-nvfp4"`, `"bf16"`. Computes `output = input @ weight^T + bias` in-place; `input`/`weight` are `[M,K]`/`[N,K]`; `sfa`/`sfb` are CUTLASS SfAtom 128×4 swizzled uint8 scale factors (exact shapes in docstring `:73-84`); `output` `[M,N]` bf16 pre-allocated. `epilogue=SituQuant` fuses SiTU-GLU + FP8 requant.
- `halops/gemm/group_wise_quant.py` — `group_wise_quant(tensor, mode=..., use_swizzle=True)` → `(quantized, scales)` (per README verify example `:95-96`).
- `halops/attention/decoder_attention.py:26` — `decoder_attention(q_input, cu_seq_q, seq_lens_kv, seq_len_encoder, seq_len_decoder, cache_k, cache_v, block_tables, attn_out, q_dequant_scale=None, kv_dequant_scale=None, head_num=0, kv_head_num=0, head_dim=128, max_seq_k=0, mtp_steps=0, cache_quant_type="none") -> None` — paged-KV GQA decode; `q_input` `[batch, kv_head_num, 64, head_dim]`; `cache_k/v` `[num_blocks, kv_head_num, block_size, head_dim]`; `block_tables` `[batch, max_blocks_per_seq]`; `attn_out` `[q_token_num, head_num*head_dim]` bf16 in-place. `cache_quant_type` ∈ `"none"` (bf16) / `"block_wise_fp8"`.
- `halops/mla/mla_attention.py:26` — `mla_attention(q_or_x, hidden_states, kv_cache, page_size, positions, freqs_real, sm_scale, wq_a_weight, wq_a_sf, q_norm_weight, wq_b_weight, wq_b_sf, wkv_weight, wkv_sf, ...)` — **DeepSeek-V4-specific** MLA decode/verify MegaKernel: 64 heads × head_dim 512 (448 NoPE + 64 RoPE), q_lora 1024, kv_lora 512, c128 compressor, fp8 KV, HCA+SWA sparse attention; requires prior `mla_attention_plan` call per forward into `workspace`.
- `halops/moe/mega_ll_moe.py:233` — `mega_ll_moe(...)` with helpers `get_workspace_for_moe` `:79`, `transform_weights_for_moe` `:153`, `get_workspace_size_for_moe` `:447`.

**CLI**: none for inference. Only `benchmark/benchmark.py --config=<yaml> --backend=halops --gpu=0 [--timing-method event|profiler|cupti] [--cuda-graph]`.

**Tensor/quantization contract**: MXFP8 scales are UE8M0, NVFP4 scales UE4M3, both packed into CUTLASS SfAtom swizzled layouts — callers must use `group_wise_quant`/packing helpers rather than hand-rolled scales, or GEMMs will read garbage. FP4 weights are physically packed (`uint8`, `[M, K//2]`).

## Configuration / requirements

- GPU: **SM100 only** (README badge `:15`, `:51`); CUDA Toolkit ≥13.0, driver R580+, `compute_100f/sm_100f` (`README.md:52-53`, `setup.py:60`).
- Python ≥3.10, **PyTorch ≥2.13**, plus `apache-tvm-ffi>=0.1.11`, `nvidia-cutlass-dsl[cu13]>=4.6.2,<4.9`, `cuda-bindings>=13.2,<14`, `nvidia-cuda-nvcc>=13.5,<14` (`pyproject.toml:21-28`).
- Prebuilt wheels only for **Python 3.12 + CUDA 13.2, Linux x86_64/aarch64** (`README.md:62-66`); anything else = source build (needs nvcc, ~long compile of 26 `.cu` files).
- No model weights, no config files for serving — configuration is per-call function arguments (modes, `sm_count`, `use_pdl`, page sizes, workspace tensors).

## Code snippets (verified from repo)

Install + verify GEMM (`README.md:62-100`):
```bash
python -m pip install halops==0.2.0 -f https://www.paddlepaddle.org.cn/packages/stable/cu132/halops/
```
```python
import torch
from halops import dense_gemm, group_wise_quant

M, N, K = 128, 256, 512
a = torch.randn((M, K), device="cuda", dtype=torch.bfloat16)
b = torch.randn((N, K), device="cuda", dtype=torch.bfloat16)

a_fp8, scale_a = group_wise_quant(a, mode="w8a8-mxfp8", use_swizzle=True)
b_fp8, scale_b = group_wise_quant(b, mode="w8a8-mxfp8", use_swizzle=True)
output = torch.empty((M, N), device="cuda", dtype=torch.bfloat16)
dense_gemm(a_fp8, b_fp8, scale_a, scale_b, output, mode="w8a8-mxfp8")
print(output.shape, output.dtype)   # torch.Size([128, 256]) torch.bfloat16
```
Native BF16 (no quant):
```python
output = torch.empty((M, N), device="cuda", dtype=torch.bfloat16)
dense_gemm(a, b, None, None, output, mode="bf16")
```

Benchmark one op:
```bash
cd benchmark
python benchmark.py --config=gemm/dense_w8a8.yaml --backend=halops --gpu=0
python benchmark.py --config=attention/prefill_chunked_c16_gqa14-1.yaml --gpu=0
python benchmark.py --config=moe/mega_ll_moe_w8a8_blockwise_tp4.yaml --gpu=0,1,2,3
```

## Gotchas

- **SM100 (Blackwell) only** — no sm_90/sm_100a fallback; a compile for any other arch fails at the gencode flag, and even if patched the kernels use tcgen05/TMEM instructions that don't exist elsewhere. An LLM agent will happily `pip install halops` on an A100/H100 box and get a confusing CUDA error or illegal-instruction at runtime.
- **PyTorch ≥2.13 is futuristic/very new** — most environments have 2.4–2.8; you must build torch from source or use a matching wheel index. The prebuilt wheel only covers py3.12+cu13.2.
- **In-place outputs everywhere** — `dense_gemm(..., output)` writes into a pre-allocated tensor and returns `None`; forgetting `output = torch.empty(...)` or reusing a stale buffer silently corrupts results.
- **Scale-factor layout is exotic** — SfAtom 128×4 swizzled uint8 layouts with UE8M0/UE4M3 encodings; always produce scales via `group_wise_quant`, never `tensor / max`.
- **Deeply model-specific APIs** — `mla_attention` is hard-coded to the DSV4 attention config (64×512 heads, specific lora ranks, c128 compressor); it is not a generic MLA kernel you can point at arbitrary weights.
- **Paged-attention contract is SGLang/vLLM-style** — `block_tables`, `cu_seq_q`, `seq_lens_*`, paged KV caches must be maintained by *your* serving engine; HALOps provides no cache management.
- **Weight transforms required** — MoE paths need `transform_weights_for_moe` repacking and workspace allocation (`get_workspace_size_for_moe`) before the kernel call.
- **`dsl/moe/fused_latent_moe` needs `apache-tvm-ffi` + cutlass-dsl** at runtime for the DSL path.
- **No correctness harness in-package** beyond `tests/test_*.py` (pytest, needs the built extension); benchmark `refcheck` exists but is benchmark-side.
- License is clean (Apache-2.0) but the project is alpha (`Development Status :: 3 - Alpha`, pyproject) and fast-moving — pin versions.

## Minimal runnable recipe

Only viable on an **SM100 GPU + Linux + Python 3.12 + CUDA 13.2 torch**:

```bash
python -m pip install torch --index-url https://download.pytorch.org/whl/cu130   # torch>=2.13
python -m pip install halops==0.2.0 -f https://www.paddlepaddle.org.cn/packages/stable/cu132/halops/
```

```python
import torch
from halops import dense_gemm
a = torch.randn((128, 512), device="cuda", dtype=torch.bfloat16)
b = torch.randn((256, 512), device="cuda", dtype=torch.bfloat16)
out = torch.empty((128, 256), device="cuda", dtype=torch.bfloat16)
dense_gemm(a, b, None, None, out, mode="bf16")   # simplest op, no quantization needed
print(out.shape, out.dtype)
```

On any non-SM100 machine this repo is a **reference read**, not a runnable component.
