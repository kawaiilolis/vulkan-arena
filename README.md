# vulkan-arena

Trò chơi 2D top-down viết thẳng bằng **Vulkan** (C++20 + CMake), không dùng game engine. Điều khiển nhân vật chiến đấu với 4 kẻ địch có "não" là một mạng neural nhỏ (MLP) chạy trên compute shader của GPU, giữa đàn particle hàng nghìn phần tử và sàn nhà đổ bóng ray-traced.

## Điểm nổi bật

- 🎮 **Vulkan thuần** 1.3 (dynamic rendering + synchronization2), C++20, CMake + Ninja
- 🤖 **Enemy AI bằng MLP trên GPU**: mạng `8 → 24 → 16 → 4` chạy trong compute shader (~10 Hz); FSM C++ làm tham chiếu + fallback (`--fsm`)
- ✨ **16384 particle mô phỏng bằng GPU**: compute shader + vẽ bằng mesh shader (`VK_EXT_mesh_shader`)
- 💡 **Ray tracing** (`VK_KHR_ray_query`): bóng đổ thời gian thực + phản chiếu sàn từ một đèn quay quỹ đạo elip
- 🔫 **Gameplay đầy đủ**: HP, đạn, thắng/thua, HUD bằng bitmap font atlas, SFX tổng hợp bằng miniaudio
- 🚀 **GPU-driven rendering**: 4096+ entity trang trí, TLAS do GPU ghi, ghi command buffer đa luồng, block sub-allocator

## Yêu cầu

- Windows + GPU hỗ trợ Vulkan (đang phát triển & kiểm chứng trên AMD RX 7600)
- **MSYS2 UCRT64** (khuyên dùng, không cần quyền admin) — cài các package:

  ```
  pacman -S --needed mingw-w64-ucrt-x86_64-toolchain mingw-w64-ucrt-x86_64-cmake mingw-w64-ucrt-x86_64-ninja mingw-w64-ucrt-x86_64-shaderc mingw-w64-ucrt-x86_64-vulkan-headers mingw-w64-ucrt-x86_64-vulkan mingw-w64-ucrt-x86_64-vulkan-validation-layers mingw-w64-ucrt-x86_64-glfw
  ```

- Hoặc bộ CMake + Ninja + C++20 bất kỳ có trên PATH (Visual Studio 2022, MinGW…) kèm Vulkan SDK.

## Build và chạy

`build.bat` / `run.bat` tự tìm MSYS2 (biến `MSYS2_ROOT`, các vị trí thông dụng, hoặc dùng CMake có sẵn trên PATH):

```bat
build.bat        :: biên dịch (ra build\vulkan_and_game.exe)
run.bat          :: chơi
run.bat --help   :: xem tất cả tuỳ chọn
```

## Điều khiển

| Phím | Hành động |
|---|---|
| `W A S D` / phím mũi tên | Di chuyển |
| `Space` | Bắn đạn |
| `Esc` | Thoát |

Enemy đổi màu theo trạng thái: xám (Idle) → xanh dương (Patrol) → vàng (Chase) → đỏ (Attack). Bắn enemy để trừ HP; hết HP thì enemy chết và hồi sinh sau vài giây. **Sống sót 60 giây để thắng**, hết HP thì thua.

## Các cờ hay dùng

| Cờ | Tác dụng |
|---|---|
| `--fsm` | Tắt MLP, dùng FSM C++ thuần |
| `--frames N` | Chạy N frame rồi tự thoát (smoke test) |
| `--no-vsync` | Bỏ khóa FPS |
| `--verbose` | In log từng sự kiện (MLP/FSM, combat, đạn, stage stats); mặc định chỉ in log khởi động/tổng kết |
| `--rt-samples 1/2/4/8` | Số tia bóng mỗi pixel (mặc định 4) |
| `--reflections` | Bật phản chiếu RT trên sàn |
| `--particle-count P` / `--entity-count K` | Số particle / entity trang trí |
| `--rt-entity-lod K` / `--rt-lod-threshold F` | Top-K entity trang trí visible được full RT theo screen-space area (mặc định 512) / ngưỡng area px² do CPU đặt (ghi đè top-K) |
| `--rt-decimation N` | Chỉ pixel `x%N==0 && y%N==0` của entity trang trí chạy ray query (1/2/4/8/16) |
| `--legacy-particles` | Pipeline particle cũ (để A/B so sánh) |
| `--no-audio` | Tắt âm thanh |

Bảng đầy đủ 20+ cờ: [DEVLOG.md — Bảng tổng hợp cờ dòng lệnh](DEVLOG.md#bảng-tổng-hợp-cờ-dòng-lệnh).

## Cấu trúc

```
├── src/           # main.cpp (Vulkan + game loop), game.cpp/h (logic thuần C++), audio, sub_allocator
├── shaders/       # 16 shader GLSL: sprite, background RT, particle, mesh/task, MLP, entity GPU-driven
├── textures/      # PNG do tools/ sinh ra (player, enemy, obstacle, font atlas; sprite.png cũ không còn load)
├── tools/         # Python: sinh texture/sprite/font + train MLP enemy bằng numpy
├── tests/         # test logic game thuần C++ (82 check, không cần Vulkan/GPU)
├── third_party/   # stb_image, miniaudio (single-header)
├── build.bat      # tự tìm MSYS2, build bằng CMake + Ninja
└── run.bat        # chạy game (truyền thẳng tham số)
```

## Test

Logic game (va chạm, đạn, HP, thắng/thua…) được test độc lập không cần cửa sổ hay GPU — xem [tests/README.md](tests/README.md):

```powershell
& "$env:MSYS2_ROOT\ucrt64\bin\g++.exe" -std=c++20 -Isrc tests/game_logic_test.cpp src/game.cpp -o build/game_logic_test.exe
.\build\game_logic_test.exe
```

## Tài liệu chi tiết

Nhật ký phát triển đầy đủ (10 bước + 22 mở rộng, thông số kỹ thuật từng thành phần, hiệu năng, lỗi thường gặp, hướng dẫn chuyển sang Visual Studio 2022): **[DEVLOG.md](DEVLOG.md)**.