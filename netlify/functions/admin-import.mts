import { handle } from '../../server/lib/handler';
import { importInvites } from '../../server/invite';

export default handle((store, caller, input: Parameters<typeof importInvites>[2]) => importInvites(store, caller, input));
