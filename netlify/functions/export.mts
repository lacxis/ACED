import { handle } from '../../server/lib/handler';
import { exportReport, type ExportInput } from '../../server/export';

export default handle((store, caller, input: ExportInput) => exportReport(store, caller, input));
