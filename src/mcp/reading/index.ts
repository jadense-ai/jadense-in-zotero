import type { Tool } from '../types'
import { sourceTools } from './source'
import { libraryTools } from './library'
import { noteTools } from './notes'
import { comparisonTools } from './compare'

export const readTools:Tool[] = [...libraryTools, ...sourceTools, ...noteTools, ...comparisonTools]
