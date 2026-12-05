import { readFile } from 'node:fs';
import { readdir } from 'fs/promises';
import { createServer } from 'http';
import { BrowserWindow } from 'electron';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { value } from '../../core/allowed';
export const server = [readFile, readdir, createServer, BrowserWindow, McpServer, value];
export const platform = process.platform;
