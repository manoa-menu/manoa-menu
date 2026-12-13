import { Box, Typography } from '@mui/material';
import type { SdxSpecialHours } from '@/lib/sdxSpecialHours';
import {
  formatSpecialHourLine,
  specialHoursTitle,
  translateSpecialDaysLabel,
} from '@/lib/sdxSpecialHoursCopy';

interface SdxSpecialHoursNoticeProps {
  specialHours: SdxSpecialHours;
  language?: string;
}

const SdxSpecialHoursNotice = ({
  specialHours,
  language = 'English',
}: SdxSpecialHoursNoticeProps) => (
  <Box
    sx={{
      maxWidth: 560,
      mx: 'auto',
      mt: 2,
      p: 2.5,
      border: '1px solid',
      borderColor: 'divider',
      borderRadius: 2,
      bgcolor: 'background.paper',
      textAlign: 'center',
    }}
  >
    <Typography variant="h5" sx={{ fontWeight: 600, mb: 0.5 }}>
      {specialHoursTitle(language)}
    </Typography>
    <Typography variant="subtitle1" color="text.secondary" sx={{ mb: 2 }}>
      {specialHours.dateRangeLabel}
    </Typography>

    {specialHours.blocks.map((block) => (
      <Box key={`${block.daysLabel}-${block.hours.map((h) => h.label).join('-')}`} sx={{ mb: 1.5 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          {translateSpecialDaysLabel(block.daysLabel, language)}
        </Typography>
        {block.hours.map((hour) => (
          <Typography key={`${hour.label}-${hour.timeRange ?? 'closed'}`} variant="body1">
            {formatSpecialHourLine(hour.label, hour.timeRange, hour.closed, language)}
          </Typography>
        ))}
      </Box>
    ))}
  </Box>
);

export default SdxSpecialHoursNotice;
