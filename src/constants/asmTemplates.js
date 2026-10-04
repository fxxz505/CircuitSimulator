// 预置汇编程序模板（新 ISA，见 src/sim/isa.js）
// 每个模板都由 tests/cpu.test.js 汇编并在 src/sim/cpu.js 上端到端运行验证。
// 默认外设端口：TIMER 0x20-0x22、EXT_RAM 0x80-0x82、IO_PORT(GPIO) 0x90-0x92、UART 0xA0-0xA1

export const ASM_TEMPLATES = [
  {
    id: 'led_blink',
    name: 'LED闪烁',
    description: 'GPIO(0x90) 的 Q0 交替输出 1/0，中间带延时循环',
    source: `; LED 闪烁：GPIO 端口 0x90 的 Q0 接 LED
.equ GPIO, 0x90
.equ DELAY, 5

start:
    LDI R1, 1          ; LED 亮
    OUT R1, GPIO
    CALL delay
    LDI R1, 0          ; LED 灭
    OUT R1, GPIO
    CALL delay
    JMP start

; 延时子程序：R0 从 DELAY 递减到 0
delay:
    LDI R0, DELAY
d_loop:
    DEC R0             ; 结果为 0 时 Z=1
    JNE d_loop
    RET
`
  },
  {
    id: 'counter',
    name: '计数器',
    description: 'R0 从 0 计数到 9 并输出到 GPIO(0x90)，到 10 后归零循环',
    source: `; 0..9 循环计数器，输出到 GPIO 0x90
.equ GPIO, 0x90
.equ LIMIT, 10

    LDI R0, 0
loop:
    OUT R0, GPIO       ; 输出当前值
    INC R0
    CMPI R0, LIMIT     ; R0 == 10 ?
    JNE loop           ; 不等则继续
    LDI R0, 0          ; 等于则归零
    JMP loop
`
  },
  {
    id: 'memory_copy',
    name: '内存拷贝',
    description: '用 LDP 读取 ROM 中的 .db 常量表，用 ST [Rs] 复制到数据 RAM 0x40 起',
    source: `; 把 ROM 中的常量表复制到数据 RAM 0x40..0x47
.equ DST, 0x40
.equ LEN, 8

    LDI R1, table      ; 源指针（ROM 地址）
    LDI R2, DST        ; 目标指针（RAM 地址）
    LDI R3, LEN        ; 计数
copy:
    LDP R0, [R1]       ; R0 ← ROM[R1] 低 8 位
    ST R0, [R2]        ; RAM[R2] ← R0（寄存器间接寻址）
    INC R1
    INC R2
    DEC R3
    JNE copy
    HALT

table:
    .db 0x11, 0x22, 0x33, 0x44, 0x55, 0x66, 0x77, 0x88
`
  },
  {
    id: 'calculator',
    name: '乘法计算',
    description: '移位相加法计算 13 × 11 = 143，结果在 R2 并存入 RAM[0x00]',
    source: `; 8 位乘法：R2 = R0 × R1（移位相加）
    LDI R0, 13         ; 被乘数
    LDI R1, 11         ; 乘数
    LDI R2, 0          ; 积
mul_loop:
    CMPI R1, 0
    JEQ mul_done
    SHR R1             ; 最低位移入 C
    JCC no_add
    ADD R2, R0
no_add:
    SHL R0
    JMP mul_loop
mul_done:
    ST R2, [0x00]
    HALT
`
  },
  {
    id: 'fibonacci',
    name: '斐波那契数列',
    description: '把斐波那契数存入 RAM 0x10 起，直到 8 位加法进位（C=1）为止',
    source: `; 斐波那契：1 1 2 3 5 8 13 ... 233，存入 RAM[0x10..]
.equ BUF, 0x10

    LDI R0, 1          ; a
    LDI R1, 1          ; b
    LDI R3, BUF        ; 写指针
    ST R0, [R3]
    INC R3
fib:
    ST R1, [R3]
    INC R3
    MOV R2, R1
    ADD R2, R0         ; c = a + b，溢出时 C=1
    JCS done
    MOV R0, R1
    MOV R1, R2
    JMP fib
done:
    HALT
`
  },
  {
    id: 'stack_demo',
    name: '子程序与栈',
    description: 'CALL/RET/PUSH/POP 演示：子程序求 1+2+…+10 = 55，调用后寄存器与 SP 恢复',
    source: `; 子程序求和：sum(R0) 返回 R1 = 1+2+...+R0
    LDI R4, 0xAA       ; R4 应在调用后保持不变
    LDI R0, 10
    CALL sum
    ST R1, [0x00]      ; RAM[0] = 55
    HALT

sum:
    PUSH R4            ; 保存被调用者寄存器
    PUSH R0
    LDI R1, 0
s_loop:
    ADD R1, R0
    DEC R0
    JNE s_loop
    POP R0
    POP R4
    RET
`
  },
  {
    id: 'ext_ram_rw',
    name: 'EXT_RAM读写',
    description: '开启地址自增，把 0..15 写入外部 RAM，再读回求和（=120）',
    source: `; 外部 RAM：ADDR=0x80 DATA=0x81 CTRL=0x82（CTRL bit1 = 地址自增）
.equ RAM_ADDR, 0x80
.equ RAM_DATA, 0x81
.equ RAM_CTRL, 0x82

    LDI R0, 0x02
    OUT R0, RAM_CTRL   ; 开启自增
    LDI R0, 0
    OUT R0, RAM_ADDR   ; 地址 = 0
    LDI R1, 0          ; 写入值
w_loop:
    OUT R1, RAM_DATA   ; mem[addr++] = R1（每次写只自增一次）
    INC R1
    CMPI R1, 16
    JNE w_loop

    LDI R0, 0
    OUT R0, RAM_ADDR   ; 回到地址 0
    LDI R2, 0          ; 和
    LDI R3, 16         ; 计数
r_loop:
    IN R1, RAM_DATA    ; R1 = mem[addr++]
    ADD R2, R1
    DEC R3
    JNE r_loop
    ST R2, [0x00]      ; RAM[0] = 120
    HALT
`
  },
  {
    id: 'timer_irq',
    name: '定时器中断',
    description: 'TIMER 周期模式每 10 拍触发 IRQ，中断服务程序计数并输出到 GPIO',
    source: `; 定时器中断：STATUS=0x20（读清） PRELOAD=0x21 CMD=0x22
; CMD: bit0 启动  bit2 周期模式  bit[6:4] 预分频
; 中断向量固定为 0x02：IE=1 且 IRQ 有效时压栈 PC、FLAGS 后跳转到 0x02
.equ T_STATUS, 0x20
.equ T_PRELOAD, 0x21
.equ T_CMD, 0x22
.equ GPIO, 0x90
.equ COUNT, 0x10

.org 0x00
    JMP main

.org 0x02
isr:
    PUSH R0
    IN R0, T_STATUS    ; 读 STATUS 清除中断标志
    LD R0, [COUNT]
    INC R0
    ST R0, [COUNT]
    OUT R0, GPIO       ; 中断次数输出到 GPIO
    POP R0
    IRET               ; 恢复 FLAGS、PC 并重新开中断

main:
    LDI R0, 0
    ST R0, [COUNT]
    LDI R0, 10
    OUT R0, T_PRELOAD  ; 每 10 拍到期
    LDI R0, 0x05       ; 启动 + 周期模式
    OUT R0, T_CMD
    EI
idle:
    HALT               ; 低功耗等待，中断唤醒
    JMP idle
`
  },
  {
    id: 'uart_hello',
    name: 'UART 发送字符串',
    description: '轮询 UART 状态，把 "Hello!" 逐字节以 8N1 帧发送（终端可见）',
    source: `; UART：DATA=0xA0  STATUS=0xA1（bit1 = TX FIFO 未满）
.equ U_DATA, 0xA0
.equ U_STAT, 0xA1

    LDI R1, msg        ; 字符串在 ROM 中的地址
next:
    LDP R0, [R1]
    CMPI R0, 0
    JEQ done           ; 遇到 0 结束
wait:
    IN R2, U_STAT
    ANDI R2, 0x02
    JEQ wait           ; FIFO 满则等待
    OUT R0, U_DATA
    INC R1
    JMP next
done:
    HALT

msg:
    .db "Hello!", '\\n', 0
`
  },
  {
    id: 'io_port_demo',
    name: 'GPIO 输入输出',
    description: 'GPIO 低 4 位设为输出、高 4 位为输入；把输入的高 4 位镜像到低 4 位输出',
    source: `; GPIO：DATA=0x90  DDR=0x91（1=输出）  PIN=0x92（输入引脚）
.equ G_DATA, 0x90
.equ G_DDR, 0x91
.equ G_PIN, 0x92

    LDI R0, 0x0F
    OUT R0, G_DDR      ; D0-D3 输出，D4-D7 输入
loop:
    IN R1, G_PIN       ; 读输入引脚
    SHR R1
    SHR R1
    SHR R1
    SHR R1             ; 高 4 位移到低 4 位
    OUT R1, G_DATA     ; Q0-Q3 = D4-D7
    JMP loop
`
  },
  {
    id: 'empty',
    name: '空白模板',
    description: '空的汇编程序模板',
    source: `; 在此编写你的汇编程序
; 寄存器 R0-R7（R7 = SP），标志 Z C N V
; 常用指令：LDI MOV ADD SUB CMP/CMPI Jcc(JEQ JNE JCS JCC JMI JPL) JMP
;           LD/ST [addr] 或 [Rs]、IN/OUT 端口、CALL/RET、PUSH/POP、EI/DI/IRET、HALT
; 伪指令：.org .db .equ   注释：; 或 //

start:
    ; 在此编写代码
    HALT
`
  }
]

export function getTemplateById(id) {
  return ASM_TEMPLATES.find(t => t.id === id) || ASM_TEMPLATES[ASM_TEMPLATES.length - 1]
}

export function getTemplateList() {
  return ASM_TEMPLATES.map(t => ({ id: t.id, name: t.name, description: t.description }))
}
