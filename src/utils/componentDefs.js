// 元件定义查询（内置 + 自定义）。
// ENGINE 可能把自定义元件相关函数从 componentTypes.js 移到 useCustomComponents.js（消除循环依赖），
// 这里用命名空间导入 + 存在性判断，两种位置都能工作。
import * as types from '../constants/componentTypes'
import * as custom from '../composables/useCustomComponents'

const pick = name => (typeof custom[name] === 'function' ? custom[name] : (typeof types[name] === 'function' ? types[name] : null))

/** 内置元件类型表 */
export function builtinTypes() {
  return types.COMPONENT_TYPES || {}
}

/** 是否为内置类型 */
export function isBuiltinType(type) {
  return Object.prototype.hasOwnProperty.call(builtinTypes(), type)
}

/** 查询元件定义；未知类型返回 null */
export function getComponentDef(type) {
  if (isBuiltinType(type)) return builtinTypes()[type]
  const fn = pick('getCustomComponentDef')
  return fn ? fn(type) || null : null
}

/** 刷新“自定义”分类（函数不存在时静默跳过） */
export function refreshCustomCategory() {
  const fn = pick('updateCategoriesWithCustom')
  if (fn) fn()
}
