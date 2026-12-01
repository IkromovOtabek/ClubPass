using System.Globalization;
using System.Text;

namespace ClubPass.Core;

/// <summary>Pul — tiyin (long). packages/shared/src/format.ts'dagi formatSum bilan bir xil ko'rinish.</summary>
public static class Money
{
    public const long TiyinPerSum = 100;

    public static long ParseTiyin(string value) =>
        long.Parse(value, NumberStyles.AllowLeadingSign, CultureInfo.InvariantCulture);

    /// <summary>5233338 → "52 333,38 so'm" (minglik ajratuvchi — bo'linmas bo'sh joy)</summary>
    public static string FormatSum(long tiyin, string unit = "so'm")
    {
        var negative = tiyin < 0;
        var abs = negative ? -(decimal)tiyin : tiyin;
        var sum = decimal.Truncate(abs / TiyinPerSum);
        var rest = (int)(abs - sum * TiyinPerSum);

        var digits = sum.ToString(CultureInfo.InvariantCulture);
        var sb = new StringBuilder();
        for (var i = 0; i < digits.Length; i++)
        {
            if (i > 0 && (digits.Length - i) % 3 == 0) sb.Append(' ');
            sb.Append(digits[i]);
        }
        if (rest > 0) sb.Append(',').Append(rest.ToString("00", CultureInfo.InvariantCulture));
        return (negative ? "−" : "") + sb + (unit.Length > 0 ? " " + unit : "");
    }

    /// <summary>01:05 yoki 1:02:05</summary>
    public static string FormatDuration(TimeSpan span)
    {
        var s = Math.Max(0, (long)span.TotalSeconds);
        var h = s / 3600;
        var m = s % 3600 / 60;
        var sec = s % 60;
        return h > 0
            ? string.Create(CultureInfo.InvariantCulture, $"{h}:{m:00}:{sec:00}")
            : string.Create(CultureInfo.InvariantCulture, $"{m:00}:{sec:00}");
    }
}
