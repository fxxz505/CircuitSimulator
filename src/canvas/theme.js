// 画布主题：颜色、字体、尺寸常量集中管理

export const GRID_SIZE = 20

export const WIRE_COLORS = {
  high: '#00ff00',        // 高电平主线
  highFlow: '#ccffcc',    // 信号流动虚线
  low: '#666666',         // 低电平主线
  lowGlow: '#4a5568',     // 低电平指示
  selected: '#0078d4',    // 选中蓝
  hovered: 'rgba(255,170,0,0.25)', // 悬停橙
  temp: '#0078d4',        // 临时连线蓝
  valid: '#00ff00',       // 合法目标绿
  invalid: '#ff4444',     // 非法目标红
  clock: '#00cccc',       // 时钟线青
  control: '#ff8800',     // 控制线（时钟输入）橙
  bus: '#aa00ff',         // 总线紫
  branch: '#66ff99',      // 分支线浅绿
  nodeBranch: '#0078d4',  // 分支节点蓝
  nodeNormal: '#aaaaaa',  // 普通节点灰
  nodeEdit: '#ffffff',    // 编辑节点白
  nodeDrag: '#ffd700',    // 拖拽节点金
  portHigh: '#00ff00',    // 高电平端口
  portLow: '#555555',     // 低电平端口
  portHover: '#0078d4',   // 悬停端口蓝
  portUnconnected: '#888888', // 未连接端口
  xState: '#ff4444',      // X 冲突态红
  zState: '#8a8a8a',      // Z 高阻态灰
  label: '#ffffff',
  labelBg: '#1e1e1e'
}

export const UI_COLORS = {
  background: '#1e1e1e',
  gridMinor: '#252525',
  gridMajor: '#333333',
  gridAxis: '#4a4a4a',
  shellFill: '#2d2d2d',
  selection: '#0078d4',
  hover: '#4a9eff',
  guide: '#ff6a00'
}

export const FONT_UI = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif'
export const FONT_MONO = 'Consolas, "Courier New", monospace'

export function uiFont(size, bold = false) {
  return `${bold ? 'bold ' : ''}${size}px ${FONT_UI}`
}
export function monoFont(size, bold = false) {
  return `${bold ? 'bold ' : ''}${size}px ${FONT_MONO}`
}

// LED 颜色属性（comp.props.color）名称 → 颜色
export const LED_COLORS = {
  red: '#ff2020',
  green: '#20ff40',
  blue: '#3080ff',
  yellow: '#ffdd00',
  white: '#ffffff',
  orange: '#ff8800'
}

// 动画帧间隔（30fps）
export const ANIM_FRAME_MS = 1000 / 30
