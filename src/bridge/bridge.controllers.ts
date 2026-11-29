import type {Response} from 'express';
import {UserId, Public} from '../auth/auth.decorators.js';
import {BridgeService, toBridge} from './bridge.service.js';
import type {BridgeModuleOptions} from './bridge.options.js';
import {Controller, Delete, Get, Param, ParseUUIDPipe, Post, Res, type Type} from '@nestjs/common';

@Controller('bridge')
class SingleBridgeController {
  constructor(private bridges: BridgeService) {}

  @Get()
  async get(@UserId() u: string) {
    const b = await this.bridges.get(u);
    return b ? {...toBridge(b), online: this.bridges.isOnline(b)} : null;
  }

  @Post()
  create(@UserId() u: string) {
    return this.bridges.create(u);
  }

  @Delete()
  async remove(@UserId() u: string) {
    await this.bridges.remove(u);
    return {ok: true};
  }
}

@Controller('bridges')
class MultiBridgeController {
  constructor(private bridges: BridgeService) {}

  @Get()
  async list(@UserId() u: string) {
    return (await this.bridges.list(u)).map(b => ({...toBridge(b), online: this.bridges.isOnline(b)}));
  }

  @Post()
  create(@UserId() u: string) {
    return this.bridges.create(u);
  }

  @Delete(':id')
  async remove(@UserId() u: string, @Param('id', ParseUUIDPipe) id: string) {
    await this.bridges.remove(u, id);
    return {ok: true};
  }
}

function agentController(opts: BridgeModuleOptions): Type<unknown> {
  @Controller('bridge')
  class BridgeAgentController {
    @Public()
    @Get(opts.agentFile)
    async agent(@Res() res: Response) {
      res
        .type(opts.agent.contentType)
        .set('cache-control', 'no-store')
        .send(await opts.agent.source());
    }
  }
  return BridgeAgentController;
}

export function bridgeControllers(opts: BridgeModuleOptions): Type<unknown>[] {
  return [opts.mode === 'single' ? SingleBridgeController : MultiBridgeController, agentController(opts)];
}
